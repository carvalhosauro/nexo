import { beforeAll, beforeEach, expect, test } from 'bun:test';
import { asc, eq } from 'drizzle-orm';
import type { ChatClient } from '../src/chat/client';
import type { Db } from '../src/db/client';
import { notifications, people } from '../src/db/schema';
import { addBusinessDays } from '../src/decisions/notices';
import { approve, contest } from '../src/decisions/respond';
import { proposeRevocation, resolveRetirement, supersede } from '../src/decisions/retire';
import { createDecision, reviseDecision, setApprovers } from '../src/decisions/write';
import { sendDue } from '../src/jobs/notify';
import { testEnv } from './http-support';
import { actorOf, draft, makeFeature, makePerson, testDb } from './support';

type Person = Awaited<ReturnType<typeof makePerson>>;
let db: Db;
let ana: Person;
let beto: Person;
let caio: Person;
let featureId: number;
const env = testEnv();
const DAY = 86_400_000;

beforeAll(async () => {
  db = await testDb();
  const linked = (name: string) =>
    makePerson(db, { name, chatUser: `users/${name}`, chatSpace: `spaces/${name}` });
  ana = await linked('Ana');
  beto = await linked('Beto');
  caio = await linked('Caio');
  featureId = (await makeFeature(db)).id;
}, 120_000);
beforeEach(async () => {
  await db.delete(notifications);
});

const make = (over: object = {}) =>
  createDecision(db, actorOf(beto), draft({ featureId, approverIds: [ana.id], ...over }));
const rows = (kind?: string) =>
  db
    .select()
    .from(notifications)
    .where(kind ? eq(notifications.kind, kind as 'ack') : undefined)
    .orderBy(asc(notifications.id));

function fakeChat() {
  const sent: { space: string; text: string }[] = [];
  const client: ChatClient = {
    send: async (space, message) => {
      sent.push({ space, text: JSON.stringify(message) });
    },
  };
  return { sent, client };
}
const later = (ms = 0) => new Date(Date.now() + 1000 + ms);

test('business days skip the weekend', () => {
  const tz = 'America/Sao_Paulo';
  const add = (iso: string, n: number) => addBusinessDays(new Date(iso), n, tz).toISOString();
  expect(add('2026-12-18T15:00:00Z', 2)).toBe('2026-12-22T15:00:00.000Z');
  expect(add('2026-12-19T15:00:00Z', 2)).toBe('2026-12-22T15:00:00.000Z');
  expect(add('2026-12-21T15:00:00Z', 5)).toBe('2026-12-28T15:00:00.000Z');
  // Saturday 01:00 in UTC is still Friday in São Paulo.
  expect(add('2026-12-19T01:00:00Z', 2)).toBe('2026-12-23T01:00:00.000Z');
});

test('approval is asked now and reminded twice, until answered', async () => {
  const d = await make();
  expect((await rows()).map((n) => [n.personId, n.kind])).toEqual(
    Array(3).fill([ana.id, 'approve']),
  );
  const { sent, client } = fakeChat();
  expect(await sendDue(db, client, env, later())).toBe(1);
  expect(sent[0]?.space).toBe('spaces/Ana');
  expect(sent[0]?.text).toContain('Cupom não acumula com cashback');
  expect(await sendDue(db, client, env, later())).toBe(0);
  expect(await sendDue(db, client, env, later(5 * DAY))).toBe(1);
  await approve(db, actorOf(ana), d.number, d.revisionId);
  expect(await sendDue(db, client, env, later(30 * DAY))).toBe(0);
});

test('an edited text asks again and drops the old notices', async () => {
  const d = await make();
  const input = draft({ featureId, approverIds: [ana.id], choice: 'Outra escolha' });
  await reviseDecision(db, actorOf(beto), d.number, input, d.revisionId);
  const { sent, client } = fakeChat();
  expect(await sendDue(db, client, env, later())).toBe(1);
  expect(sent[0]?.text).toContain('Outra escolha');
});

test('a new approver is asked', async () => {
  const d = await make();
  await setApprovers(db, actorOf(beto), d.number, [caio.id]);
  const { sent, client } = fakeChat();
  await sendDue(db, client, env, later());
  expect(sent.map((s) => s.space)).toEqual(['spaces/Caio']);
});

test('participants hear once, when it takes force', async () => {
  const d = await make({ participantIds: [caio.id] });
  expect(await rows('ack')).toEqual([]);
  await approve(db, actorOf(ana), d.number, d.revisionId);
  await approve(db, actorOf(ana), d.number, d.revisionId);
  expect((await rows('ack')).map((n) => n.personId)).toEqual([caio.id]);
});

test('whoever recorded hears about a contest', async () => {
  const d = await make();
  await contest(db, actorOf(ana), d.number, d.revisionId, 'Falta o jurídico');
  const { sent, client } = fakeChat();
  await sendDue(db, client, env, later());
  expect(sent.map((s) => s.space)).toEqual(['spaces/Beto']);
  expect(sent[0]?.text).toContain('Falta o jurídico');
});

test('old approvers are asked to release, for a replacement or a revocation', async () => {
  const old = await make();
  await approve(db, actorOf(ana), old.number, old.revisionId);
  await db.delete(notifications);
  const input = draft({ featureId, title: 'Regra nova', approverIds: [caio.id] });
  const next = await supersede(db, actorOf(beto), old.number, input);
  expect((await rows('retire')).map((n) => [n.personId, n.decisionId])).toEqual(
    Array(3).fill([ana.id, next.number]),
  );
  const { retirementId } = await proposeRevocation(db, actorOf(beto), old.number, 'Saiu do ar');
  const { sent, client } = fakeChat();
  await sendDue(db, client, env, later());
  const toAna = sent.filter((s) => s.space === 'spaces/Ana').map((s) => s.text);
  expect(toAna).toHaveLength(2);
  expect(toAna.join()).toContain('Regra nova');
  expect(toAna.join()).toContain('Saiu do ar');
  await resolveRetirement(db, actorOf(ana), retirementId, 'reject', { reason: 'Ainda vale' });
  // Asking again after a refusal is a new request.
  await proposeRevocation(db, actorOf(beto), old.number, 'Agora sim');
  const again = fakeChat();
  await sendDue(db, again.client, env, later());
  expect(again.sent.map((s) => s.text).join()).toContain('Agora sim');
});

test('a failed send is tried after 1, 5 and 30 minutes, then stops', async () => {
  await make();
  await db.delete(notifications).where(eq(notifications.kind, 'ack'));
  let calls = 0;
  const down: ChatClient = {
    send: async () => {
      calls += 1;
      throw new Error('chat 503');
    },
  };
  const start = later().getTime();
  const MIN = 60_000;
  const at = (m: number) => sendDue(db, down, env, new Date(start + m * MIN));
  await at(0);
  await at(0.5);
  expect(calls).toBe(1);
  await at(1);
  await at(5);
  expect(calls).toBe(2);
  await at(6);
  await at(35);
  expect(calls).toBe(3);
  await at(36);
  await at(500);
  expect(calls).toBe(4);
  const [first] = await rows();
  expect(first).toMatchObject({ attempts: 4, sentAt: null });
  expect(first?.lastError).toContain('chat 503');
});

test('two loops at once send each notice once', async () => {
  await Promise.all([make(), make(), make()]);
  const { sent, client } = fakeChat();
  const slow: ChatClient = {
    send: async (...args) => {
      await Bun.sleep(20);
      return client.send(...args);
    },
  };
  await Promise.all([sendDue(db, slow, env, later()), sendDue(db, slow, env, later())]);
  expect(sent).toHaveLength(3);
});

test('people without chat, or a server without it, are skipped quietly', async () => {
  const p = await makePerson(db);
  await make({ approverIds: [p.id] });
  const { sent, client } = fakeChat();
  expect(await sendDue(db, client, env, later())).toBe(0);
  expect(sent).toEqual([]);
  const [first] = await rows();
  expect(first).toMatchObject({ lastError: 'not applicable', attempts: 0 });
  await make();
  expect(await sendDue(db, null, env, later())).toBe(0);
  // Turning the chat on later must not flood people with the past.
  expect(await sendDue(db, client, env, later())).toBe(0);
});

test('someone who left gets nothing', async () => {
  const p = await makePerson(db, { chatUser: 'users/x', chatSpace: 'spaces/x' });
  await make({ approverIds: [p.id] });
  await db.update(people).set({ active: false }).where(eq(people.id, p.id));
  const { client } = fakeChat();
  expect(await sendDue(db, client, env, later())).toBe(0);
});
