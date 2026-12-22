import { and, eq, notInArray } from 'drizzle-orm';
import type { Db } from '../db/client';
import { approvers, decisions, notifications, participants, retirements } from '../db/schema';

export type NoticeKind = 'approve' | 'retire' | 'ack' | 'contested';
type Notice = {
  personId: number;
  kind: NoticeKind;
  decisionId: number;
  revisionId: number;
  sendAfter?: Date;
  /** Tells apart notices that would otherwise look the same. */
  about?: string;
};

const DAY = 86_400_000;
const REMINDERS = [2, 5];
const TIMEZONE = process.env.TIMEZONE || 'America/Sao_Paulo';

/** Same time of day, n working days later. Holidays count as working days. */
export function addBusinessDays(date: Date, n: number, timeZone: string): Date {
  const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone });
  let at = date;
  for (let left = n; left > 0; ) {
    at = new Date(at.getTime() + DAY);
    if (!['Sat', 'Sun'].includes(weekday.format(at))) left -= 1;
  }
  return at;
}

/** Runs inside the transaction of the change, so a notice exists only if the change does. */
async function enqueue(tx: Db, n: Notice): Promise<void> {
  const { about = '0', ...row } = n;
  const dedupeKey = [n.kind, n.revisionId, n.personId, about].join(':');
  await tx
    .insert(notifications)
    .values({ ...row, dedupeKey })
    .onConflictDoNothing();
}

async function askWithReminders(tx: Db, n: Notice): Promise<void> {
  const now = new Date();
  for (const days of [0, ...REMINDERS]) {
    const about = `${n.about ?? ''}+${days}`;
    await enqueue(tx, { ...n, about, sendAfter: addBusinessDays(now, days, TIMEZONE) });
  }
}

/** Asks everyone whose answer this decision waits for. Safe to call after any change. */
export async function ask(tx: Db, number: number): Promise<void> {
  const [d] = await tx.select().from(decisions).where(eq(decisions.id, number));
  const revisionId =
    d?.proposedRevisionId ?? (d?.status === 'awaiting' ? d.currentRevisionId : null);
  if (!revisionId) return;
  const own = await tx.select().from(approvers).where(eq(approvers.decisionId, number));
  for (const { personId } of own) {
    await askWithReminders(tx, { personId, kind: 'approve', decisionId: number, revisionId });
  }
  const [request] = await tx
    .select()
    .from(retirements)
    .where(and(eq(retirements.successorId, number), eq(retirements.status, 'pending')));
  if (!request) return;
  const old = await tx
    .select()
    .from(approvers)
    .where(
      and(
        eq(approvers.decisionId, request.decisionId),
        // Whoever approves both answers once, on the new decision.
        own.length
          ? notInArray(
              approvers.personId,
              own.map((a) => a.personId),
            )
          : undefined,
      ),
    );
  for (const { personId } of old) {
    await askWithReminders(tx, {
      personId,
      kind: 'retire',
      decisionId: number,
      revisionId,
      about: String(request.id),
    });
  }
}

export async function askToRevoke(
  tx: Db,
  number: number,
  revisionId: number,
  retirementId: number,
): Promise<void> {
  const list = await tx.select().from(approvers).where(eq(approvers.decisionId, number));
  for (const { personId } of list) {
    await askWithReminders(tx, {
      personId,
      kind: 'retire',
      decisionId: number,
      revisionId,
      about: String(retirementId),
    });
  }
}

/** Tells participants about a decision that now applies. */
export async function tellParticipants(tx: Db, number: number): Promise<void> {
  const [d] = await tx.select().from(decisions).where(eq(decisions.id, number));
  if (d?.status !== 'in_force' || !d.currentRevisionId) return;
  const list = await tx.select().from(participants).where(eq(participants.decisionId, number));
  for (const { personId } of list) {
    const revisionId = d.currentRevisionId;
    await enqueue(tx, { personId, kind: 'ack', decisionId: number, revisionId });
  }
}

/** Tells whoever recorded a decision that it was contested. */
export async function tellRecorder(tx: Db, number: number, revisionId: number, by: number | null) {
  const [d] = await tx.select().from(decisions).where(eq(decisions.id, number));
  if (!d || d.recordedBy === by) return;
  await enqueue(tx, {
    personId: d.recordedBy,
    kind: 'contested',
    decisionId: number,
    revisionId,
  });
}
