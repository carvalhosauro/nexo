import { and, eq, ne, sql } from 'drizzle-orm';
import { audit } from '../audit';
import type { Db } from '../db/client';
import { decisions, retirements } from '../db/schema';
import { ask, askToRevoke, tellRecorder } from '../jobs/notify';
import { type DraftInput, draftSchema, parse, reasonSchema } from './draft';
import { assertHuman, settle } from './respond';
import { type Actor, DomainError } from './types';
import { approverIdsOf, insertDecision, lock, revision, type Saved } from './write';

export type RetirementRow = typeof retirements.$inferSelect;

export async function retirementFor(
  tx: Db,
  successorId: number,
): Promise<RetirementRow | undefined> {
  const [row] = await tx.select().from(retirements).where(eq(retirements.successorId, successorId));
  return row;
}

export async function supersede(
  db: Db,
  actor: Actor,
  oldNumber: number,
  raw: DraftInput,
): Promise<Saved> {
  const input = parse(draftSchema, raw);
  if (input.choice === null)
    throw new DomainError('invalid', 'A substituta precisa de uma escolha');
  return db.transaction(async (tx) => {
    const old = await lock(tx, oldNumber);
    if (old.status !== 'in_force') {
      throw new DomainError('invalid', `D-${oldNumber} não está vigente`);
    }
    const before = input.before ?? (await revision(tx, old.currentRevisionId)).choice;
    const saved = await insertDecision(tx, actor, { ...input, before });
    await tx.insert(retirements).values({
      decisionId: oldNumber,
      kind: 'supersede',
      successorId: saved.number,
      requestedBy: actor.personId,
    });
    await ask(tx, saved.number);
    await audit(tx, actor, 'propose_supersede', 'decision', oldNumber, { by: saved.number });
    return saved;
  });
}

export async function proposeRevocation(
  db: Db,
  actor: Actor,
  number: number,
  rawReason: string,
): Promise<{ retirementId: number }> {
  const reason = parse(reasonSchema, rawReason);
  return db.transaction(async (tx) => {
    const row = await lock(tx, number);
    if (row.status !== 'in_force') throw new DomainError('invalid', `D-${number} não está vigente`);
    const [pending] = await tx
      .select()
      .from(retirements)
      .where(
        and(
          eq(retirements.decisionId, number),
          eq(retirements.kind, 'revoke'),
          eq(retirements.status, 'pending'),
        ),
      );
    if (pending) throw new DomainError('invalid', 'Já há um pedido de revogação aguardando');
    const [created] = await tx
      .insert(retirements)
      .values({ decisionId: number, kind: 'revoke', reason, requestedBy: actor.personId })
      .returning();
    if (!created) throw new Error('retirement not inserted');
    await askToRevoke(tx, number, row.currentRevisionId ?? 0, created.id);
    await audit(tx, actor, 'propose_revoke', 'decision', number, { id: created.id });
    return { retirementId: created.id };
  });
}

export async function resolveRetirement(
  db: Db,
  actor: Actor,
  retirementId: number,
  verdict: 'approve' | 'reject',
  opts: { reason?: string; seenRevisionId?: number } = {},
): Promise<void> {
  assertHuman(actor);
  await db.transaction(async (tx) => {
    const [found] = await tx.select().from(retirements).where(eq(retirements.id, retirementId));
    if (!found) throw new DomainError('not_found', 'Pedido não encontrado');
    await lock(tx, found.decisionId);
    // Read again now that nobody else can change it.
    const [request] = await tx.select().from(retirements).where(eq(retirements.id, retirementId));
    if (!request) throw new DomainError('not_found', 'Pedido não encontrado');

    const isApprover = (await approverIdsOf(tx, request.decisionId)).includes(actor.personId);
    if (!isApprover && actor.role !== 'admin') {
      throw new DomainError('forbidden', 'Só quem aprovou a decisão antiga libera a troca');
    }
    const reason =
      verdict === 'reject' || !isApprover ? parse(reasonSchema, opts.reason ?? '') : opts.reason;

    if (request.successorId !== null) {
      const successor = await lock(tx, request.successorId);
      if (successor.currentRevisionId !== opts.seenRevisionId) {
        throw new DomainError('stale', 'O texto mudou. Abra a versão atual.');
      }
    }
    if (request.status !== 'pending') {
      if (request.status === 'approved' && verdict === 'approve') return;
      throw new DomainError('invalid', 'Este pedido já foi respondido');
    }

    await tx
      .update(retirements)
      .set({
        status: verdict === 'approve' ? 'approved' : 'rejected',
        resolvedBy: actor.personId,
        resolvedReason: reason ?? null,
        resolvedAt: new Date(),
      })
      .where(eq(retirements.id, retirementId));
    const action = isApprover ? 'release' : 'release_override';
    // The reason lives in the request, where an administrator can hide it. An override keeps a copy.
    const data = isApprover ? { verdict } : { verdict, reason };
    await audit(tx, actor, action, 'decision', request.decisionId, data);

    if (request.kind === 'revoke') {
      if (verdict === 'approve') await retire(tx, request.decisionId, 'revoked', null);
    } else if (request.successorId !== null) {
      if (verdict === 'approve') await settle(tx, actor, request.successorId);
      else await turnDown(tx, request.successorId, actor.personId);
    }
  });
}

/** The replacement was refused, so its author has to look at it again. */
async function turnDown(tx: Db, successorId: number, by: number | null): Promise<void> {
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
