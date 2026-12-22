import { beforeAll, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { addBusinessDays, dayOf, monthsBefore } from '../src/dates';
import type { Db } from '../src/db/client';
import { decisions, features } from '../src/db/schema';
import { coverage, featureLinks } from '../src/decisions/coverage';
import type { DraftInput } from '../src/decisions/draft';
import { linkDecisions } from '../src/decisions/links';
import { approve, contest } from '../src/decisions/respond';
import { proposeRevocation, resolveRetirement, supersede } from '../src/decisions/retire';
import { createDecision } from '../src/decisions/write';
import { markConsulted, mergeFeatures } from '../src/taxonomy';
import { actorOf, draft, makeFeature, makePerson, testDb } from './support';

let db: Db;
let ana: Awaited<ReturnType<typeof makePerson>>;
let admin: typeof ana;

beforeAll(async () => {
  db = await testDb();
  ana = await makePerson(db, { name: 'Ana' });
  admin = await makePerson(db, { name: 'Chefe', role: 'admin' });
}, 120_000);

type Over = Partial<DraftInput>;
const feature = async () => (await makeFeature(db)).id;

const record = (featureId: number, over: Over = {}) =>
  createDecision(db, actorOf(ana), draft({ approverIds: [ana.id], ...over, featureId }));

async function inForce(featureId: number, over: Over = {}) {
  const d = await record(featureId, over);
  await approve(db, actorOf(ana), d.number, d.revisionId);
  return d;
}

async function revoke(number: number) {
  const { retirementId } = await proposeRevocation(db, actorOf(ana), number, 'Saiu do ar');
  await resolveRetirement(db, actorOf(ana), retirementId, 'approve');
}

async function find(id: number, now = new Date()) {
  const found = (await coverage(db, now, 'UTC')).find((f) => f.id === id);
  if (!found) throw new Error(`feature ${id} is not listed`);
  return found;
}
/** Pretends the feature's decisions were recorded on this day. */
const recordedOn = (id: number, day: string) =>
  db
    .update(decisions)
    .set({ createdAt: new Date(`${day}T12:00:00Z`) })
    .where(eq(decisions.featureId, id));
const inDays = (n: number) => addBusinessDays(new Date(), n, 'UTC');

test('health follows the most serious problem', async () => {
  const empty = await feature();
  expect(await find(empty)).toMatchObject({
    health: 'empty',
    decisions: 0,
    lastDecision: null,
    gaps: [],
  });

  const ok = await feature();
  await inForce(ok);
  expect(await find(ok)).toMatchObject({ health: 'recorded', gaps: [] });

  const noWhy = await feature();
  const d = await inForce(noWhy, { rationale: null });
  expect(await find(noWhy)).toMatchObject({
    health: 'incomplete',
    gaps: [{ kind: 'no_rationale', number: d.number }],
  });

  const open = await feature();
  await record(open, { choice: null });
  expect(await find(open)).toMatchObject({ health: 'incomplete', gaps: [{ kind: 'open' }] });

  const both = await feature();
  await inForce(both, { rationale: null });
  const bad = await record(both);
  await contest(db, actorOf(ana), bad.number, bad.revisionId, 'Falta o teto');
  const worst = await find(both);
  expect(worst.health).toBe('disputed');
  expect(worst.gaps.map((g) => g.kind)).toEqual(['contested', 'no_rationale']);

  const revoked = await feature();
  await revoke((await inForce(revoked)).number);
  expect(await find(revoked)).toMatchObject({ health: 'empty', decisions: 1 });
});

test('a conflict counts only while both decisions are in force', async () => {
  const [a, b] = [await feature(), await feature()];
  const [x, y] = [await inForce(a), await inForce(b)];
  await linkDecisions(db, actorOf(ana), x.number, y.number, 'conflicts_with');
  expect(await find(a)).toMatchObject({
    health: 'disputed',
    gaps: [{ kind: 'conflict', number: x.number }],
  });
  expect(await find(b)).toMatchObject({
    health: 'disputed',
    gaps: [{ kind: 'conflict', number: y.number }],
  });
  await revoke(y.number);
  expect(await find(a)).toMatchObject({ health: 'recorded', gaps: [] });
});

test('an approval is late after five business days', async () => {
  const id = await feature();
  const d = await record(id);
  expect(await find(id, inDays(4))).toMatchObject({
    health: 'incomplete',
    gaps: [{ kind: 'asked', number: d.number, pending: ['Ana'] }],
  });
  expect(await find(id, inDays(6))).toMatchObject({
    health: 'incomplete',
    gaps: [{ kind: 'waiting', number: d.number, pending: ['Ana'] }],
  });
});

test('a replacement waiting only for the old approver names that person', async () => {
  const id = await feature();
  const old = await inForce(id);
  const beto = await makePerson(db, { name: 'Beto' });
  const next = await supersede(
    db,
    actorOf(beto),
    old.number,
    draft({ featureId: id, approverIds: [beto.id] }),
  );
  await approve(db, actorOf(beto), next.number, next.revisionId);
  // The old one still holds, so the feature is covered while people answer.
  expect(await find(id, inDays(4))).toMatchObject({
    health: 'recorded',
    gaps: [{ kind: 'asked', number: next.number, pending: ['Ana'] }],
  });
  expect(await find(id, inDays(6))).toMatchObject({
    gaps: [{ kind: 'waiting', number: next.number, pending: ['Ana'] }],
  });
});

test('a pending request to revoke is late too', async () => {
  const id = await feature();
  const d = await inForce(id);
  await proposeRevocation(db, actorOf(ana), d.number, 'Saiu do ar');
  expect((await find(id, inDays(4))).gaps).toEqual([]);
  expect(await find(id, inDays(6))).toMatchObject({
    gaps: [{ kind: 'waiting', number: d.number, pending: ['Ana'] }],
  });
});

test('the last decision is the newest date among approved decisions and revocations', async () => {
  const id = await feature();
  await inForce(id, { decidedOn: { date: '2026-03-12', precision: 'day' } });
  const later = await record(id, { decidedOn: { date: '2026-06-01', precision: 'day' } });
  expect((await find(id)).lastDecision).toBe('2026-03-12');
  await approve(db, actorOf(ana), later.number, later.revisionId);
  expect((await find(id)).lastDecision).toBe('2026-06-01');
  await revoke(later.number);
  expect((await find(id)).lastDecision).toBe(dayOf(new Date(), 'UTC'));

  const undated = await feature();
  await inForce(undated, { decidedOn: null });
  expect((await find(undated)).lastDecision).toBe(dayOf(new Date(), 'UTC'));
});

test('an old decision imported today keeps its old date', async () => {
  const id = await feature();
  await inForce(id, { decidedOn: { date: '2024-05-01', precision: 'month' } });
  expect((await find(id)).lastDecision).toBe('2024-05-01');
});

test('after a merge, decisions count for the feature that stayed', async () => {
  const [from, into] = [await feature(), await feature()];
  await inForce(from, { decidedOn: { date: '2026-06-01', precision: 'day' } });
  await inForce(into, { decidedOn: { date: '2026-03-12', precision: 'day' } });
  await mergeFeatures(db, actorOf(admin), from, into);
  expect((await coverage(db, new Date(), 'UTC')).map((f) => f.id)).not.toContain(from);
  expect(await find(into)).toMatchObject({ decisions: 2, lastDecision: '2026-06-01' });
});

test('the day of a moment depends on where people are', () => {
  const late = new Date('2026-03-13T01:30:00Z');
  expect(dayOf(late, 'UTC')).toBe('2026-03-13');
  expect(dayOf(late, 'America/Sao_Paulo')).toBe('2026-03-12');
});

test('months before a day end on a day that exists', () => {
  expect(monthsBefore('2026-12-22', 6)).toBe('2026-06-22');
  expect(monthsBefore('2026-08-31', 6)).toBe('2026-02-28');
  expect(monthsBefore('2026-03-15', 6)).toBe('2025-09-15');
});

test('activity tells work without decisions from a feature that is only quiet', async () => {
  const now = new Date('2026-12-22T12:00:00Z');
  const cases = [
    ['2026-05-22', '2026-12-12', 'unrecorded'],
    [null, '2026-12-12', 'unrecorded'],
    ['2026-05-22', '2026-11-12', 'idle'],
    ['2026-05-22', null, 'idle'],
    ['2026-10-22', '2026-12-12', null],
    [null, null, null],
    [null, '2026-11-12', null],
    ['2026-06-22', '2026-12-12', null], // exactly six months is not more than six
    ['2026-05-22', '2026-11-22', 'unrecorded'], // the 30th day still counts
  ] as const;
  for (const [decided, consulted, activity] of cases) {
    const id = await feature();
    if (decided) await inForce(id, { decidedOn: { date: decided, precision: 'day' } });
    if (decided) await recordedOn(id, decided);
    if (consulted) await markConsulted(db, id, consulted);
    expect([decided, consulted, (await find(id, now)).activity]).toEqual([
      decided,
      consulted,
      activity,
    ]);
  }
});

test('a feature with something waiting for an answer is not one without new decisions', async () => {
  const id = await feature();
  await markConsulted(db, id, dayOf(new Date(), 'UTC'));
  expect((await find(id)).activity).toBe('unrecorded');
  await record(id);
  expect((await find(id)).activity).toBeNull();
});

test('a lookup made to import an old decision is not use without decisions', async () => {
  const id = await feature();
  const today = dayOf(new Date(), 'UTC');
  await markConsulted(db, id, today);
  await inForce(id, { decidedOn: { date: '2024-05-01', precision: 'day' } });
  expect((await find(id)).activity).toBe('idle');
  // An agent comes back on a later day and there is still nothing newer.
  await recordedOn(id, '2026-11-30');
  await markConsulted(db, id, '2026-12-01');
  expect((await find(id, new Date('2026-12-22T12:00:00Z'))).activity).toBe('unrecorded');
});

test('a draft forgotten for months does not hide that a feature is in use', async () => {
  const id = await feature();
  const now = new Date('2026-12-22T12:00:00Z');
  await inForce(id, { decidedOn: { date: '2024-05-01', precision: 'day' } });
  await record(id);
  await markConsulted(db, id, '2026-12-20');
  await recordedOn(id, '2026-11-01');
  expect((await find(id, now)).activity).toBeNull();
  await recordedOn(id, '2024-06-01');
  expect((await find(id, now)).activity).toBe('unrecorded');
});

test('merging keeps the most recent lookup day', async () => {
  const dayAfterMerge = async (from: string | null, into: string | null) => {
    const [a, b] = [await feature(), await feature()];
    if (from) await markConsulted(db, a, from);
    if (into) await markConsulted(db, b, into);
    await mergeFeatures(db, actorOf(admin), a, b);
    const [row] = await db.select().from(features).where(eq(features.id, b));
    return row?.consultedOn;
  };
  expect(await dayAfterMerge('2026-12-10', '2026-11-01')).toBe('2026-12-10');
  expect(await dayAfterMerge('2026-11-01', '2026-12-10')).toBe('2026-12-10');
  expect(await dayAfterMerge('2026-11-01', null)).toBe('2026-11-01');
  expect(await dayAfterMerge(null, null)).toBeNull();
});

test('links join features, not decisions of the same one', async () => {
  const [a, b] = [await feature(), await feature()];
  const [x, y, z] = [await inForce(a), await inForce(a), await inForce(b)];
  const between = async () =>
    (await featureLinks(db)).filter((l) => [a, b].includes(l.from) || [a, b].includes(l.to));
  await linkDecisions(db, actorOf(ana), x.number, y.number, 'depends_on');
  expect(await between()).toEqual([]);
  await linkDecisions(db, actorOf(ana), x.number, z.number, 'depends_on');
  await linkDecisions(db, actorOf(ana), y.number, z.number, 'depends_on');
  expect(await between()).toEqual([{ from: a, to: b, kind: 'depends_on' }]);
  await linkDecisions(db, actorOf(ana), z.number, x.number, 'conflicts_with');
  expect(await between()).toHaveLength(2);
  await revoke(z.number);
  expect(await between()).toEqual([]);
});
