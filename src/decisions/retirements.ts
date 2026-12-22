import { and, eq, ne, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { decisions, retirements } from '../db/schema';
import { tellRecorder } from './notices';
import { lock } from './records';

export type RetirementRow = typeof retirements.$inferSelect;

export async function retirementFor(
  tx: Db,
  successorId: number,
): Promise<RetirementRow | undefined> {
  const [row] = await tx.select().from(retirements).where(eq(retirements.successorId, successorId));
  return row;
}

/** The replacement was refused, so its author has to look at it again. */
export async function turnDown(tx: Db, successorId: number, by: number | null): Promise<void> {
  const [row] = await tx
    .update(decisions)
    .set({ status: 'contested' })
    .where(eq(decisions.id, successorId))
    .returning();
  if (row?.currentRevisionId) await tellRecorder(tx, successorId, row.currentRevisionId, by);
}

/** Ends a decision, closes the other requests about it and flags what depended on it. */
export async function retire(
  tx: Db,
  number: number,
  status: 'superseded' | 'revoked',
  successorId: number | null,
): Promise<void> {
  // A reason still under suggestion ends with it.
  await tx
    .update(decisions)
    .set({ status, endedAt: new Date(), proposedRevisionId: null })
    .where(eq(decisions.id, number));
  const why = successorId
    ? `D-${number} já foi substituída por D-${successorId}`
    : `D-${number} já foi revogada`;
  const rivals = await tx
    .update(retirements)
    .set({ status: 'rejected', resolvedReason: why, resolvedAt: new Date() })
    .where(
      and(
        eq(retirements.decisionId, number),
        ne(retirements.status, 'rejected'),
        sql`${retirements.successorId} is distinct from ${successorId}`,
        // The revocation that just went through is not its own rival.
        successorId === null ? eq(retirements.kind, 'supersede') : undefined,
      ),
    )
    .returning();
  for (const { successorId: rival } of rivals) {
    if (rival !== null) await turnDown(tx, rival, null);
  }
  await tx.execute(sql`update decisions set review_needed = true
    where status not in ('superseded', 'revoked') and id in (
      select from_id from decision_links where to_id = ${number} and kind = 'depends_on')`);
}

/** The text changed, so whoever approved the old decision has to look again. */
export async function reopenRequest(tx: Db, successorId: number): Promise<void> {
  const request = await retirementFor(tx, successorId);
  if (!request) return;
  let target = await lock(tx, request.decisionId);
  while (target.status === 'superseded') {
    const [next] = await tx
      .select()
      .from(retirements)
      .where(and(eq(retirements.decisionId, target.id), eq(retirements.status, 'approved')));
    if (!next?.successorId) break;
    target = await lock(tx, next.successorId);
  }
  if (target.status !== 'in_force') {
    // Nothing left to replace: the decision stands on its own.
    await tx.delete(retirements).where(eq(retirements.id, request.id));
    return;
  }
  await tx
    .update(retirements)
    .set({
      decisionId: target.id,
      status: 'pending',
      resolvedBy: null,
      resolvedReason: null,
      resolvedAt: null,
    })
    .where(eq(retirements.id, request.id));
}
