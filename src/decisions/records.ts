import { eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { approvers, decisions, revisions } from '../db/schema';
import { DomainError, type Status } from './types';

const WRITE_LOCK = 7_263_001;

export type DecisionRow = typeof decisions.$inferSelect;
export type RevisionRow = typeof revisions.$inferSelect;
export type Saved = { number: number; revisionId: number; status: Status };

/** Makes other decision writes wait until this transaction ends. */
export const takeTurn = (tx: Db) => tx.execute(sql`select pg_advisory_xact_lock(${WRITE_LOCK})`);

/**
 * Locks the decision for the rest of the transaction. All decision writes take turns on one
 * advisory lock: replacing touches the old decision, its rivals and its dependents, and writes
 * are rare enough that ordering row locks would not pay off.
 */
export async function lock(tx: Db, number: number): Promise<DecisionRow> {
  await takeTurn(tx);
  const [row] = await tx.select().from(decisions).where(eq(decisions.id, number)).for('update');
  if (!row) throw new DomainError('not_found', `D-${number} não existe`);
  return row;
}

export async function revision(tx: Db, id: number | null): Promise<RevisionRow> {
  const [row] = await tx
    .select()
    .from(revisions)
    .where(eq(revisions.id, id ?? 0));
  if (!row) throw new DomainError('not_found', 'Versão não encontrada');
  return row;
}

export async function approverIdsOf(tx: Db, number: number): Promise<number[]> {
  const rows = await tx.select().from(approvers).where(eq(approvers.decisionId, number));
  return rows.map((r) => r.personId);
}
