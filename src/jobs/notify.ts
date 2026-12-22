import { and, asc, eq, isNull, lt, lte, notInArray, sql } from 'drizzle-orm';
import { decisionCard } from '../chat/cards';
import type { ChatClient } from '../chat/client';
import type { Db } from '../db/client';
import {
  approvers,
  decisions,
  notifications,
  participants,
  people,
  retirements,
} from '../db/schema';
import { type DecisionView, getDecision } from '../decisions/read';
import type { Env } from '../env';

export type NoticeKind = 'approve' | 'retire' | 'ack' | 'contested';
export type Notice = {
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
const RETRY_MINUTES = [1, 5, 30];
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
export async function enqueue(tx: Db, n: Notice): Promise<void> {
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

type Row = typeof notifications.$inferSelect;

/** Whether the person still owes this answer. */
function stillWaiting(n: Row, d: DecisionView): boolean {
  const mine = (list: { person: { id: number } }[]) => list.some((x) => x.person.id === n.personId);
  switch (n.kind) {
    case 'approve': {
      const waiting = d.proposed ?? (d.status === 'awaiting' ? d.current : null);
      return (
        waiting?.id === n.revisionId &&
        mine(d.approvers) &&
        !mine(waiting.responses.filter((r) => r.kind === 'approve'))
      );
    }
    case 'retire': {
      const id = Number(n.dedupeKey.split(':')[3]?.split('+')[0]);
      return (
        (d.replaces?.retirementId === id &&
          d.replaces.status === 'pending' &&
          d.status === 'awaiting' &&
          d.current.id === n.revisionId) ||
        d.requests.some((r) => r.retirementId === id && r.kind === 'revoke')
      );
    }
    case 'ack':
      return (
        d.status === 'in_force' &&
        d.participants.some((p) => p.person.id === n.personId && p.seenRevision === null)
      );
    case 'contested':
      return true;
  }
}

/** Handles one notice that is due. Null when there is none. */
async function sendNext(
  db: Db,
  chat: ChatClient | null,
  env: Env,
  now: Date,
): Promise<boolean | null> {
  return db.transaction(async (tx) => {
    // Another loop skips the row this one holds.
    const [n] = await tx
      .select()
      .from(notifications)
      .where(
        and(
          isNull(notifications.sentAt),
          lte(notifications.sendAfter, now),
          lt(notifications.attempts, RETRY_MINUTES.length + 1),
        ),
      )
      .orderBy(asc(notifications.id))
      .limit(1)
      .for('update', { skipLocked: true });
    if (!n) return null;
    const mark = (set: Partial<Row>) =>
      tx.update(notifications).set(set).where(eq(notifications.id, n.id));
    const [person] = await tx.select().from(people).where(eq(people.id, n.personId));
    const space = person?.active ? person.chatSpace : null;
    const d = chat && space ? await getDecision(tx, n.decisionId) : null;
    if (!chat || !space || !d || !person || !stillWaiting(n, d)) {
      await mark({ sentAt: now, lastError: 'not applicable' });
      return false;
    }
    const reminder = /\+[1-9]\d*$/.test(n.dedupeKey);
    try {
      const card = decisionCard({ kind: n.kind, d, person, env, reminder });
      await chat.send(space, card, `decision-notice-${n.id}`);
      await mark({ sentAt: now, lastError: null });
      return true;
    } catch (error) {
      const wait = RETRY_MINUTES[n.attempts] ?? 0;
      await mark({
        attempts: n.attempts + 1,
        lastError: (error as Error).message.slice(0, 500),
        sendAfter: new Date(now.getTime() + wait * 60_000),
      });
      return false;
    }
  });
}

/** Sends what is due and returns how many messages went out. */
export async function sendDue(
  db: Db,
  chat: ChatClient | null,
  env: Env,
  now: Date,
): Promise<number> {
  let sent = 0;
  for (let i = 0; i < 100; i += 1) {
    const result = await sendNext(db, chat, env, now);
    if (result === null) break;
    if (result) sent += 1;
  }
  return sent;
}

/** Forgets codes and keys that no longer serve. */
export async function cleanUp(db: Db): Promise<void> {
  await db.execute(sql`delete from chat_links where expires_at < now()`);
  await db.execute(sql`delete from device_codes where expires_at < now()`);
  await db.execute(sql`delete from sessions where expires_at < now() - interval '30 days'`);
  await db.execute(sql`delete from idempotency_keys where created_at < now() - interval '7 days'`);
}
