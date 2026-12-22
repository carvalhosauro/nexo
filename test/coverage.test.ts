import { beforeAll, expect, test } from 'bun:test';
import { addBusinessDays, dayOf } from '../src/dates';
import type { Db } from '../src/db/client';
import { coverage } from '../src/decisions/coverage';
import type { DraftInput } from '../src/decisions/draft';
import { linkDecisions } from '../src/decisions/links';
import { approve, contest } from '../src/decisions/respond';
import { proposeRevocation, resolveRetirement, supersede } from '../src/decisions/retire';
import { createDecision } from '../src/decisions/write';
import { mergeFeatures } from '../src/taxonomy';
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
  expect(await find(id, inDays(4))).toMatchObject({ health: 'incomplete', gaps: [] });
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
