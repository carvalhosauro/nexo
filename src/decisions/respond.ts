import { and, eq, inArray } from 'drizzle-orm';
import { audit } from '../audit';
import type { Db } from '../db/client';
import { decisions, participants, responses, retirements } from '../db/schema';
import { parse, reasonSchema } from './draft';
import { tellParticipants, tellRecorder } from './notices';
import { approverIdsOf, type DecisionRow, lock } from './records';
import { retire, retirementFor } from './retirements';
import { type Actor, DomainError, type Status } from './types';

export function assertHuman(actor: Actor): void {
  if (actor.via === 'agent') {
    throw new DomainError(
      'forbidden',
      'Aprovar, contestar e dar ciência é só para a própria pessoa',
    );
  }
}

/** The revision people are being asked about right now. */
function waitingRevision(row: DecisionRow): number | null {
  if (row.status === 'in_force') return row.proposedRevisionId;
  return row.status === 'awaiting' ? row.currentRevisionId : null;
}

/** Puts a revision in force once every listed approver has approved it. */
export async function settle(tx: Db, actor: Actor, number: number): Promise<Status> {
  const row = await lock(tx, number);
  const revisionId = waitingRevision(row);
  if (revisionId === null) return row.status;
  const ids = await approverIdsOf(tx, number);
  if (ids.length === 0) return row.status;
  const approved = await tx
    .select({ id: responses.id })
    .from(responses)
    .where(
      and(
        eq(responses.revisionId, revisionId),
        eq(responses.kind, 'approve'),
        inArray(responses.personId, ids),
      ),
    );
  if (approved.length < ids.length) return row.status;
  const request = row.status === 'awaiting' ? await retirementFor(tx, number) : undefined;
  if (request && request.status !== 'approved') return row.status;
  await tx
    .update(decisions)
    .set({
      currentRevisionId: revisionId,
      proposedRevisionId: null,
      status: 'in_force',
      approvedAt: row.approvedAt ?? new Date(),
    })
    .where(eq(decisions.id, number));
  if (request) await retire(tx, request.decisionId, 'superseded', number);
  await tellParticipants(tx, number);
  await audit(tx, actor, 'in_force', ['decision', number], { revision: revisionId });
  return 'in_force';
}

const respond = (
  tx: Db,
  actor: Actor,
  revisionId: number,
  kind: 'approve' | 'contest' | 'ack',
  reason?: string,
) =>
  tx
    .insert(responses)
    .values({ revisionId, personId: actor.personId, kind, reason, via: actor.via })
    .onConflictDoNothing();

async function assertAsked(tx: Db, actor: Actor, row: DecisionRow, revisionId: number) {
  if (!(await approverIdsOf(tx, row.id)).includes(actor.personId)) {
    throw new DomainError('forbidden', 'Você não está na lista de aprovadores desta decisão');
  }
  const waiting = waitingRevision(row);
  if (revisionId !== (waiting ?? row.currentRevisionId)) {
    throw new DomainError('stale', 'O texto mudou. Abra a versão atual.');
  }
  return waiting;
}

/** Approving the new decision also releases the old one when the person approved both. */
async function releaseIfOwn(tx: Db, actor: Actor, number: number): Promise<void> {
  const request = await retirementFor(tx, number);
  if (request?.status !== 'pending') return;
  if (!(await approverIdsOf(tx, request.decisionId)).includes(actor.personId)) return;
  await tx
    .update(retirements)
    .set({ status: 'approved', resolvedBy: actor.personId, resolvedAt: new Date() })
    .where(eq(retirements.id, request.id));
  await audit(tx, actor, 'release', ['decision', request.decisionId], { verdict: 'approve' });
}

export async function approve(
  db: Db,
  actor: Actor,
  number: number,
  revisionId: number,
): Promise<{ status: Status }> {
  assertHuman(actor);
  return db.transaction(async (tx) => {
    const row = await lock(tx, number);
    const waiting = await assertAsked(tx, actor, row, revisionId);
    if (waiting === null) {
      // A double click or a retry: the answer already counted.
      const [mine] = await tx
        .select()
        .from(responses)
        .where(
          and(
            eq(responses.revisionId, revisionId),
            eq(responses.personId, actor.personId),
            eq(responses.kind, 'approve'),
          ),
        );
      if (mine && row.status === 'in_force') return { status: row.status };
      throw new DomainError('invalid', 'Esta decisão não está aguardando aprovação');
    }
    await respond(tx, actor, revisionId, 'approve');
    await audit(tx, actor, 'approve', ['decision', number], { revision: revisionId });
    await releaseIfOwn(tx, actor, number);
    return { status: await settle(tx, actor, number) };
  });
}

export async function contest(
  db: Db,
  actor: Actor,
  number: number,
  revisionId: number,
  rawReason: string,
): Promise<{ status: Status }> {
  assertHuman(actor);
  const reason = parse(reasonSchema, rawReason);
  return db.transaction(async (tx) => {
    const row = await lock(tx, number);
    if ((await assertAsked(tx, actor, row, revisionId)) === null) {
      throw new DomainError('invalid', 'Esta decisão não está aguardando aprovação');
    }
    await respond(tx, actor, revisionId, 'contest', reason);
    const status: Status = row.proposedRevisionId ? row.status : 'contested';
    await tx
      .update(decisions)
      .set({ status, proposedRevisionId: null })
      .where(eq(decisions.id, number));
    await tellRecorder(tx, number, revisionId, actor.personId);
    await audit(tx, actor, 'contest', ['decision', number], { revision: revisionId });
    return { status };
  });
}

export async function acknowledge(
  db: Db,
  actor: Actor,
  number: number,
  revisionId: number,
): Promise<void> {
  assertHuman(actor);
  return db.transaction(async (tx) => {
    const row = await lock(tx, number);
    const [listed] = await tx
      .select()
      .from(participants)
      .where(and(eq(participants.decisionId, number), eq(participants.personId, actor.personId)));
    if (!listed) throw new DomainError('forbidden', 'Você não está entre os participantes');
    if (row.currentRevisionId !== revisionId) {
      throw new DomainError('stale', 'O texto mudou. Abra a versão atual.');
    }
    await respond(tx, actor, revisionId, 'ack');
    await audit(tx, actor, 'ack', ['decision', number], { revision: revisionId });
  });
}
