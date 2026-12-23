import { and, eq } from 'drizzle-orm';
import { audit } from '../audit';
import type { Db } from '../db/client';
import { retirements } from '../db/schema';
import { type DraftInput, draftSchema, parse, reasonSchema } from './draft';
import { ask, askToRevoke } from './notices';
import { approverIdsOf, lock, revision, type Saved } from './records';
import { assertHuman, settle } from './respond';
import { type RetirementRow, retire, turnDown } from './retirements';
import { type Actor, assertRole, DomainError } from './types';
import { insertDecision } from './write';

export async function supersede(
  db: Db,
  actor: Actor,
  oldNumber: number,
  raw: DraftInput,
): Promise<Saved> {
  assertRole(actor, 'member');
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
    await audit(tx, actor, 'propose_supersede', ['decision', oldNumber], { by: saved.number });
    return saved;
  });
}

export async function proposeRevocation(
  db: Db,
  actor: Actor,
  number: number,
  rawReason: string,
): Promise<{ retirementId: number }> {
  assertRole(actor, 'member');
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
    await audit(tx, actor, 'propose_revoke', ['decision', number], { id: created.id });
    return { retirementId: created.id };
  });
}

/** Locks the old decision, then reads the request that nobody else can change now. */
async function lockRequest(tx: Db, id: number): Promise<RetirementRow> {
  const read = async () => {
    const [row] = await tx.select().from(retirements).where(eq(retirements.id, id));
    if (!row) throw new DomainError('not_found', 'Pedido não encontrado');
    return row;
  };
  await lock(tx, (await read()).decisionId);
  return read();
}

/** Whether the person approved the old decision. Administrators may answer without it. */
async function assertMayResolve(tx: Db, actor: Actor, request: RetirementRow): Promise<boolean> {
  const isApprover = (await approverIdsOf(tx, request.decisionId)).includes(actor.personId);
  if (!isApprover && actor.role !== 'admin') {
    throw new DomainError('forbidden', 'Só quem aprovou a decisão antiga libera a troca');
  }
  return isApprover;
}

async function assertSuccessorSeen(tx: Db, request: RetirementRow, seen?: number): Promise<void> {
  if (request.successorId === null) return;
  const successor = await lock(tx, request.successorId);
  if (successor.currentRevisionId !== seen) {
    throw new DomainError('stale', 'O texto mudou. Abra a versão atual.');
  }
}

async function close(tx: Db, actor: Actor, id: number, approved: boolean, reason?: string) {
  await tx
    .update(retirements)
    .set({
      status: approved ? 'approved' : 'rejected',
      resolvedBy: actor.personId,
      resolvedReason: reason ?? null,
      resolvedAt: new Date(),
    })
    .where(eq(retirements.id, id));
}

/** What the answer changes in the decisions themselves. */
async function carryOut(tx: Db, actor: Actor, request: RetirementRow, approved: boolean) {
  if (request.kind === 'revoke') {
    if (approved) await retire(tx, request.decisionId, 'revoked', null);
    return;
  }
  if (request.successorId === null) return;
  if (approved) await settle(tx, actor, request.successorId);
  else await turnDown(tx, request.successorId, actor.personId);
}

export async function resolveRetirement(
  db: Db,
  actor: Actor,
  retirementId: number,
  verdict: 'approve' | 'reject',
  opts: { reason?: string; seenRevisionId?: number } = {},
): Promise<void> {
  assertHuman(actor);
  const approved = verdict === 'approve';
  await db.transaction(async (tx) => {
    const request = await lockRequest(tx, retirementId);
    const isApprover = await assertMayResolve(tx, actor, request);
    const mustExplain = !approved || !isApprover;
    const reason = mustExplain ? parse(reasonSchema, opts.reason ?? '') : opts.reason;
    await assertSuccessorSeen(tx, request, opts.seenRevisionId);
    if (request.status === 'approved' && approved) return;
    if (request.status !== 'pending') {
      throw new DomainError('invalid', 'Este pedido já foi respondido');
    }
    await close(tx, actor, request.id, approved, reason);
    const action = isApprover ? 'release' : 'release_override';
    // The reason lives in the request, where an administrator can hide it. An override keeps a copy.
    const data = isApprover ? { verdict } : { verdict, reason };
    await audit(tx, actor, action, ['decision', request.decisionId], data);
    await carryOut(tx, actor, request, approved);
  });
}
