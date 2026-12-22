import { beforeAll, expect, test } from 'bun:test';
import type { Db } from '../src/db/client';
import type { DraftInput } from '../src/decisions/draft';
import { redactRevision } from '../src/decisions/redact';
import { approve } from '../src/decisions/respond';
import { proposeRevocation, resolveRetirement, supersede } from '../src/decisions/retire';
import {
  chainOf,
  decisionStory,
  featureTimeline,
  type TimelineEntry,
} from '../src/decisions/timeline';
import { createDecision } from '../src/decisions/write';
import { actorOf, draft, makeFeature, makePerson, testDb } from './support';

const TZ = 'America/Sao_Paulo';
let db: Db;
let ana: Awaited<ReturnType<typeof makePerson>>;
let admin: typeof ana;

beforeAll(async () => {
  db = await testDb();
  ana = await makePerson(db, { name: 'Ana' });
  admin = await makePerson(db, { name: 'Chefe', role: 'admin' });
}, 120_000);

type Over = Partial<DraftInput>;

const record = (featureId: number, over: Over = {}) =>
  createDecision(db, actorOf(ana), draft({ approverIds: [ana.id], ...over, featureId }));

async function inForce(featureId: number, over: Over = {}) {
  const d = await record(featureId, over);
  await approve(db, actorOf(ana), d.number, d.revisionId);
  return d;
}

const ask = (old: number, featureId: number, over: Over = {}) =>
  supersede(db, actorOf(ana), old, draft({ approverIds: [ana.id], ...over, featureId }));

async function replace(old: number, featureId: number, over: Over = {}) {
  const d = await ask(old, featureId, over);
  await approve(db, actorOf(ana), d.number, d.revisionId);
  return d;
}

test('each replacement says what it replaced and why', async () => {
  const f = await makeFeature(db);
  const a = await inForce(f.id);
  const b = await ask(a.number, f.id, { rationale: 'O teto confundia', decidedOn: null });
  const [first, pending] = await featureTimeline(db, f.id, TZ);
  expect(first).toMatchObject({ number: a.number, replacedBy: null, until: null });
  expect(pending).toMatchObject({ number: b.number, replaces: null });
  await approve(db, actorOf(ana), b.number, b.revisionId);
  const [old, next] = await featureTimeline(db, f.id, TZ);
  expect(old).toMatchObject({ number: a.number, replacedBy: b.number, replaces: null });
  expect(next).toMatchObject({
    number: b.number,
    replaces: a.number,
    rationale: 'O teto confundia',
    dateIsRecorded: true,
  });
});

test('a hidden reason is not a missing one, and a revocation keeps its reason', async () => {
  const f = await makeFeature(db);
  const d = await inForce(f.id);
  await redactRevision(
    db,
    actorOf(admin),
    { revisionId: d.revisionId, fields: ['rationale'] },
    'Dado pessoal',
  );
  const { retirementId } = await proposeRevocation(db, actorOf(ana), d.number, 'Saiu do ar');
  await resolveRetirement(db, actorOf(ana), retirementId, 'approve');
  const [entry] = await featureTimeline(db, f.id, TZ);
  expect(entry).toMatchObject({
    rationale: null,
    rationaleHidden: true,
    status: 'revoked',
    revokedWhy: 'Saiu do ar',
  });
});

test('the chain keeps only the decisions that led to this one', () => {
  const entry = (number: number, replaces: number | null, replacedBy: number | null) =>
    ({ number, replaces, replacedBy }) as TimelineEntry;
  const entries = [entry(1, null, 2), entry(2, 1, 3), entry(3, 2, null), entry(4, null, null)];
  const numbers = (n: number) => chainOf(entries, n).map((e) => e.number);
  expect(numbers(2)).toEqual([1, 2, 3]);
  expect(numbers(3)).toEqual([1, 2, 3]);
  expect(numbers(4)).toEqual([4]);
});

test('the story follows a replacement that moved to another feature', async () => {
  const [x, y] = [await makeFeature(db), await makeFeature(db)];
  const a = await inForce(x.id);
  const b = await replace(a.number, y.id);
  const c = await replace(b.number, y.id);
  const other = await inForce(x.id);
  const numbers = async (featureId: number, n: number) =>
    (await decisionStory(db, featureId, n, TZ)).map((e) => e.number);
  expect(await numbers(y.id, c.number)).toEqual([a.number, b.number, c.number]);
  expect(await numbers(x.id, other.number)).toEqual([a.number, other.number]);
});
