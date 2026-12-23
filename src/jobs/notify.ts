import { and, asc, eq, isNull, lt, lte, sql } from 'drizzle-orm';
import { decisionCard } from '../chat/cards';
import type { ChatClient } from '../chat/client';
import type { Db } from '../db/client';
import { notifications, people } from '../db/schema';
import type { NoticeKind } from '../decisions/notices';
import { type DecisionView, getDecision } from '../decisions/read';
import type { Env } from '../env';

const RETRY_MINUTES = [1, 5, 30];

type Row = typeof notifications.$inferSelect;

const isAbout = (n: Row, list: { person: { id: number } }[]) =>
  list.some((x) => x.person.id === n.personId);

function owesApproval(n: Row, d: DecisionView): boolean {
  const waiting = d.proposed ?? (d.status === 'awaiting' ? d.current : null);
  if (waiting?.id !== n.revisionId || !isAbout(n, d.approvers)) return false;
  return !isAbout(
    n,
    waiting.responses.filter((r) => r.kind === 'approve'),
  );
}

function owesRelease(n: Row, d: DecisionView): boolean {
  const id = Number(n.dedupeKey.split(':')[3]?.split('+')[0]);
  if (d.requests.some((r) => r.retirementId === id && r.kind === 'revoke')) return true;
  const asked = d.replaces?.retirementId === id && d.replaces.status === 'pending';
  return asked && d.status === 'awaiting' && d.current.id === n.revisionId;
}

const owesReading = (n: Row, d: DecisionView) =>
  d.status === 'in_force' &&
  isAbout(
    n,
    d.participants.filter((p) => p.seenRevision === null),
  );

/** Whether the person still owes the answer a notice asks for. */
const STILL_WAITING: Record<NoticeKind, (n: Row, d: DecisionView) => boolean> = {
  approve: owesApproval,
  retire: owesRelease,
  ack: owesReading,
  contested: () => true,
};

/** What to send for this notice, or null when it no longer applies. */
async function messageFor(tx: Db, n: Row, env: Env) {
  const [person] = await tx.select().from(people).where(eq(people.id, n.personId));
  if (!person?.active || !person.chatSpace) return null;
  const d = await getDecision(tx, n.decisionId);
  if (!STILL_WAITING[n.kind](n, d)) return null;
  const reminder = /\+[1-9]\d*$/.test(n.dedupeKey);
  return {
    space: person.chatSpace,
    card: decisionCard({ kind: n.kind, d, person, env, reminder }),
  };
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
    const message = chat && (await messageFor(tx, n, env));
    if (!message) {
      await mark({ sentAt: now, lastError: 'not applicable' });
      return false;
    }
    try {
      await chat.send(message.space, message.card, `decision-notice-${n.id}`);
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
  await db.execute(sql`delete from entry_links where expires_at < now()`);
  await db.execute(sql`delete from device_codes where expires_at < now()`);
  await db.execute(sql`delete from sessions where expires_at < now() - interval '30 days'`);
  await db.execute(sql`delete from idempotency_keys where created_at < now() - interval '7 days'`);
}
