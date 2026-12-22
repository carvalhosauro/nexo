import { beforeAll, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import type { Db } from '../src/db/client';
import { auditLog } from '../src/db/schema';
import { linkDecisions } from '../src/decisions/links';
import { myQueue } from '../src/decisions/lists';
import { getDecision } from '../src/decisions/read';
import { approve } from '../src/decisions/respond';
import { proposeRevocation, resolveRetirement, supersede } from '../src/decisions/retire';
import { featureTimeline } from '../src/decisions/timeline';
import { createDecision, reviseDecision, updateMetadata } from '../src/decisions/write';
import { actorOf, draft, errorCode, makeFeature, makePerson, testDb } from './support';

let db: Db;
type Person = Awaited<ReturnType<typeof makePerson>>;
let ana: Person;
let beto: Person;
let caio: Person;
let admin: Person;
let featureId: number;

beforeAll(async () => {
  db = await testDb();
  ana = await makePerson(db, { name: 'Ana' });
  beto = await makePerson(db, { name: 'Beto' });
  caio = await makePerson(db, { name: 'Caio' });
  admin = await makePerson(db, { name: 'Duda', role: 'admin' });
  featureId = (await makeFeature(db)).id;
}, 120_000);

async function inForce(approvers: Person[] = [ana], over = {}) {
  const d = await createDecision(
    db,
    actorOf(beto),
    draft({ featureId, approverIds: approvers.map((p) => p.id), ...over }),
  );
  for (const p of approvers) await approve(db, actorOf(p), d.number, d.revisionId);
  return d;
}

const replace = (old: number, approver: Person, over = {}) =>
  supersede(
    db,
    actorOf(caio, 'agent'),
    old,
    draft({ featureId, choice: 'Agora acumula', approverIds: [approver.id], ...over }),
  );

const status = async (n: number) => (await getDecision(db, n)).status;
const requestOf = async (n: number) => {
  const r = (await getDecision(db, n)).replaces;
  if (!r) throw new Error('no request');
  return r.retirementId;
};

test('replacing needs the new approvers and someone who approved the old one', async () => {
  const a = await inForce();
  const b = await replace(a.number, beto);
  expect((await approve(db, actorOf(beto), b.number, b.revisionId)).status).toBe('awaiting');
  expect(await status(a.number)).toBe('in_force');
  await resolveRetirement(db, actorOf(ana), await requestOf(b.number), 'approve', {
    seenRevisionId: b.revisionId,
  });
  expect(await status(b.number)).toBe('in_force');
  expect(await status(a.number)).toBe('superseded');
});

test('releasing first and approving later also works', async () => {
  const a = await inForce();
  const b = await replace(a.number, beto);
  await resolveRetirement(db, actorOf(ana), await requestOf(b.number), 'approve', {
    seenRevisionId: b.revisionId,
  });
  expect(await status(a.number)).toBe('in_force');
  await approve(db, actorOf(beto), b.number, b.revisionId);
  expect(await status(a.number)).toBe('superseded');
});

test('approver of both decisions answers once', async () => {
  const a = await inForce();
  const b = await replace(a.number, ana);
  expect((await approve(db, actorOf(ana), b.number, b.revisionId)).status).toBe('in_force');
  expect(await status(a.number)).toBe('superseded');
});

test('one of the old approvers is enough', async () => {
  const a = await inForce([ana, beto]);
  const b = await replace(a.number, caio);
  await approve(db, actorOf(caio), b.number, b.revisionId);
  expect((await myQueue(db, beto.id)).retire.map((r) => r.decision.number)).toContain(a.number);
  await resolveRetirement(db, actorOf(beto), await requestOf(b.number), 'approve', {
    seenRevisionId: b.revisionId,
  });
  expect(await status(b.number)).toBe('in_force');
});

test('nobody else can release, and agents never can', async () => {
  const a = await inForce();
  const b = await replace(a.number, caio);
  const id = await requestOf(b.number);
  const seen = { seenRevisionId: b.revisionId };
  expect(await errorCode(resolveRetirement(db, actorOf(caio), id, 'approve', seen))).toBe(
    'forbidden',
  );
  expect(await errorCode(resolveRetirement(db, actorOf(ana, 'agent'), id, 'approve', seen))).toBe(
    'forbidden',
  );
});

test('an admin releases in the approver place, with a logged reason', async () => {
  const a = await inForce();
  const b = await replace(a.number, beto);
  await approve(db, actorOf(beto), b.number, b.revisionId);
  const id = await requestOf(b.number);
  const seen = { seenRevisionId: b.revisionId };
  expect(await errorCode(resolveRetirement(db, actorOf(admin), id, 'approve', seen))).toBe(
    'invalid',
  );
  await resolveRetirement(db, actorOf(admin), id, 'approve', { ...seen, reason: 'Ana saiu' });
  expect(await status(b.number)).toBe('in_force');
  const logs = await db.select().from(auditLog).where(eq(auditLog.action, 'release_override'));
  expect(logs.at(-1)?.data).toMatchObject({ reason: 'Ana saiu' });
});

test('refusing contests the new decision, and a fix asks for release again', async () => {
  const a = await inForce();
  const b = await replace(a.number, beto);
  const id = await requestOf(b.number);
  expect(
    await errorCode(
      resolveRetirement(db, actorOf(ana), id, 'reject', { seenRevisionId: b.revisionId }),
    ),
  ).toBe('invalid');
  await resolveRetirement(db, actorOf(ana), id, 'reject', {
    seenRevisionId: b.revisionId,
    reason: 'Ainda dá prejuízo',
  });
  let view = await getDecision(db, b.number);
  expect(view.status).toBe('contested');
  expect(view.replaces).toMatchObject({ status: 'rejected', reason: 'Ainda dá prejuízo' });
  const r = await reviseDecision(
    db,
    actorOf(caio),
    b.number,
    draft({ featureId, choice: 'Acumula até R$ 10', approverIds: [beto.id] }),
    b.revisionId,
  );
  view = await getDecision(db, b.number);
  expect(view.replaces?.status).toBe('pending');
  expect(
    await errorCode(
      resolveRetirement(db, actorOf(ana), id, 'approve', { seenRevisionId: b.revisionId }),
    ),
  ).toBe('stale');
  await resolveRetirement(db, actorOf(ana), id, 'approve', { seenRevisionId: r.revisionId });
});

test('editing after a release asks for it again', async () => {
  const a = await inForce();
  const b = await replace(a.number, beto);
  await resolveRetirement(db, actorOf(ana), await requestOf(b.number), 'approve', {
    seenRevisionId: b.revisionId,
  });
  const r = await reviseDecision(
    db,
    actorOf(beto),
    b.number,
    draft({ featureId, choice: 'Outra coisa', approverIds: [beto.id] }),
    b.revisionId,
  );
  expect((await approve(db, actorOf(beto), b.number, r.revisionId)).status).toBe('awaiting');
  expect(await status(a.number)).toBe('in_force');
});

test('of two rivals approved at the same time only one wins', async () => {
  const a = await inForce();
  const b = await replace(a.number, ana);
  const c = await replace(a.number, ana);
  const results = await Promise.allSettled([
    approve(db, actorOf(ana), b.number, b.revisionId),
    approve(db, actorOf(ana), c.number, c.revisionId),
  ]);
  expect(results.filter((r) => r.status === 'fulfilled').length).toBe(1);
  const [winner, loser] = (await status(b.number)) === 'in_force' ? [b, c] : [c, b];
  const lost = await getDecision(db, loser.number);
  expect(await status(winner.number)).toBe('in_force');
  expect(lost.status).toBe('contested');
  expect(lost.replaces?.reason).toBe(`D-${a.number} já foi substituída por D-${winner.number}`);
  // Fixing the loser aims it at the decision now in force.
  await reviseDecision(
    db,
    actorOf(caio),
    loser.number,
    draft({ featureId, approverIds: [ana.id] }),
    loser.revisionId,
  );
  expect((await getDecision(db, loser.number)).replaces?.number).toBe(winner.number);
});

test('revoking waits for release', async () => {
  const a = await inForce();
  expect(await errorCode(proposeRevocation(db, actorOf(caio), a.number, ' '))).toBe('invalid');
  const { retirementId } = await proposeRevocation(
    db,
    actorOf(caio, 'agent'),
    a.number,
    'Cashback acabou',
  );
  expect(await status(a.number)).toBe('in_force');
  expect(await errorCode(proposeRevocation(db, actorOf(caio), a.number, 'De novo'))).toBe(
    'invalid',
  );
  await resolveRetirement(db, actorOf(ana), retirementId, 'approve');
  const view = await getDecision(db, a.number);
  expect(view.status).toBe('revoked');
  expect(view.revocation).toMatchObject({ reason: 'Cashback acabou' });
});

test('history keeps what came before and until when it was valid', async () => {
  const f = await makeFeature(db);
  const a = await inForce([ana], { featureId: f.id });
  const b = await replace(a.number, ana, {
    featureId: f.id,
    decidedOn: { date: '2026-05-04', precision: 'day' },
  });
  await approve(db, actorOf(ana), b.number, b.revisionId);
  expect((await getDecision(db, b.number)).current.before).toBe('Só um dos dois por pedido');
  const old = await getDecision(db, a.number);
  expect(old.replacedBy).toMatchObject({ number: b.number, date: '2026-05-04' });
  expect(old.replacedBy?.approvedAt).toBeInstanceOf(Date);
  const [first] = await featureTimeline(db, f.id, 'UTC');
  expect(first).toMatchObject({ number: a.number, until: '2026-05-04', replacedBy: b.number });
});

test('only a decision in force can be replaced, and with a choice', async () => {
  const open = await createDecision(db, actorOf(beto), draft({ featureId, choice: null }));
  expect(await errorCode(replace(open.number, ana))).toBe('invalid');
  const a = await inForce();
  expect(await errorCode(replace(a.number, ana, { choice: null }))).toBe('invalid');
});

test('dependency cycles are refused', async () => {
  const [a, b, c] = [await inForce(), await inForce(), await inForce()];
  const link = (x: number, y: number) =>
    linkDecisions(db, actorOf(caio, 'agent'), x, y, 'depends_on');
  await link(a.number, b.number);
  await link(b.number, c.number);
  expect(await errorCode(link(c.number, a.number))).toBe('invalid');
  expect(await errorCode(link(a.number, a.number))).toBe('invalid');
});

test('decisions that depend on a retired one are flagged, not changed', async () => {
  const [base, dependent] = [await inForce(), await inForce()];
  await linkDecisions(db, actorOf(caio), dependent.number, base.number, 'depends_on');
  const b = await replace(base.number, ana);
  await approve(db, actorOf(ana), b.number, b.revisionId);
  let view = await getDecision(db, dependent.number);
  expect(view).toMatchObject({ status: 'in_force', reviewNeeded: true });
  expect(view.related).toEqual([
    expect.objectContaining({ kind: 'depends_on', direction: 'out', number: base.number }),
  ]);
  await updateMetadata(db, actorOf(caio), dependent.number, {});
  view = await getDecision(db, dependent.number);
  expect(view.reviewNeeded).toBe(false);
});
