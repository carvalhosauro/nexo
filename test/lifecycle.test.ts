import { beforeAll, expect, test } from 'bun:test';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../src/db/client';
import { auditLog, responses } from '../src/db/schema';
import { draftSchema, parse } from '../src/decisions/draft';
import { myQueue } from '../src/decisions/lists';
import { getDecision } from '../src/decisions/read';
import { redactRevision } from '../src/decisions/redact';
import { acknowledge, approve, contest } from '../src/decisions/respond';
import { featureTimeline } from '../src/decisions/timeline';
import {
  completeRationale,
  createDecision,
  reviseDecision,
  setApprovers,
  updateMetadata,
} from '../src/decisions/write';
import { actorOf, draft, errorCode, makeFeature, makePerson, testDb } from './support';

let db: Db;
let ana: Awaited<ReturnType<typeof makePerson>>;
let beto: typeof ana;
let caio: typeof ana;
let admin: typeof ana;
let featureId: number;

beforeAll(async () => {
  db = await testDb();
  ana = await makePerson(db, { name: 'Ana' });
  beto = await makePerson(db, { name: 'Beto' });
  caio = await makePerson(db, { name: 'Caio' });
  admin = await makePerson(db, { name: 'Duda', role: 'admin' });
  featureId = (await makeFeature(db, { name: 'Cupom' })).id;
}, 120_000);

const create = (over = {}) => createDecision(db, actorOf(beto), draft({ featureId, ...over }));

test('no choice makes an open decision, and choosing later asks for approval', async () => {
  const d = await create({ choice: null, approverIds: [ana.id] });
  expect(d.status).toBe('open');
  const next = await reviseDecision(
    db,
    actorOf(beto),
    d.number,
    draft({ featureId, approverIds: [ana.id] }),
    d.revisionId,
  );
  expect(next.status).toBe('awaiting');
});

test('who decided is the default approver', async () => {
  const d = await create({ decidedBy: { personId: ana.id } });
  const view = await getDecision(db, d.number);
  expect(view.status).toBe('awaiting');
  expect(view.approvers.map((a) => a.person.name)).toEqual(['Ana']);
});

test('without a known decider nobody can approve until an approver is named', async () => {
  const d = await create();
  expect(d.status).toBe('awaiting');
  expect(await errorCode(approve(db, actorOf(beto), d.number, d.revisionId))).toBe('forbidden');
  expect(await errorCode(approve(db, actorOf(admin), d.number, d.revisionId))).toBe('forbidden');
  await setApprovers(db, actorOf(beto), d.number, [ana.id]);
  expect((await approve(db, actorOf(ana), d.number, d.revisionId)).status).toBe('in_force');
});

test('a decider outside the system is kept by name', async () => {
  const d = await create({ decidedBy: { name: 'Cliente Exemplo' }, approverIds: [ana.id] });
  const view = await getDecision(db, d.number);
  expect(view.current.decidedBy).toEqual({ personId: null, name: 'Cliente Exemplo' });
});

test('every listed approver has to approve', async () => {
  const d = await create({ approverIds: [ana.id, caio.id] });
  expect((await approve(db, actorOf(ana), d.number, d.revisionId)).status).toBe('awaiting');
  expect((await getDecision(db, d.number)).pendingApprovers.map((p) => p.name)).toEqual(['Caio']);
  expect((await approve(db, actorOf(caio), d.number, d.revisionId)).status).toBe('in_force');
});

test('an agent can never approve, contest or acknowledge', async () => {
  const d = await create({ approverIds: [ana.id], participantIds: [ana.id] });
  const agent = actorOf(ana, 'agent');
  expect(await errorCode(approve(db, agent, d.number, d.revisionId))).toBe('forbidden');
  expect(await errorCode(contest(db, agent, d.number, d.revisionId, 'não'))).toBe('forbidden');
  expect(await errorCode(acknowledge(db, agent, d.number, d.revisionId))).toBe('forbidden');
});

test('approving twice, even at the same time, counts once', async () => {
  const d = await create({ approverIds: [ana.id] });
  const both = await Promise.all([
    approve(db, actorOf(ana), d.number, d.revisionId),
    approve(db, actorOf(ana), d.number, d.revisionId),
  ]);
  expect(both.map((r) => r.status)).toEqual(['in_force', 'in_force']);
  const rows = await db.select().from(responses).where(eq(responses.revisionId, d.revisionId));
  expect(rows.length).toBe(1);
});

test('contesting needs a reason, and fixing asks for approval again', async () => {
  const d = await create({ approverIds: [ana.id] });
  expect(await errorCode(contest(db, actorOf(ana), d.number, d.revisionId, '  '))).toBe('invalid');
  const c = await contest(db, actorOf(ana), d.number, d.revisionId, 'Não foi isso');
  expect(c.status).toBe('contested');
  const r = await reviseDecision(
    db,
    actorOf(beto),
    d.number,
    draft({ featureId, choice: 'Outra' }),
    d.revisionId,
  );
  expect(r.status).toBe('awaiting');
});

test('changing the text drops earlier approvals but keeps them in history', async () => {
  const d = await create({ approverIds: [ana.id, caio.id] });
  await approve(db, actorOf(ana), d.number, d.revisionId);
  const r = await reviseDecision(
    db,
    actorOf(caio),
    d.number,
    draft({ featureId, choice: 'Nova', approverIds: [ana.id, caio.id] }),
    d.revisionId,
  );
  const view = await getDecision(db, d.number);
  expect(view.pendingApprovers.map((p) => p.name).sort()).toEqual(['Ana', 'Caio']);
  expect(view.history.find((h) => h.n === 1)?.responses.map((x) => x.person.name)).toEqual(['Ana']);
  expect(await errorCode(approve(db, actorOf(ana), d.number, d.revisionId))).toBe('stale');
  expect((await approve(db, actorOf(ana), d.number, r.revisionId)).status).toBe('awaiting');
});

test('editing from an old version is refused', async () => {
  const d = await create({ approverIds: [ana.id] });
  await reviseDecision(db, actorOf(beto), d.number, draft({ featureId }), d.revisionId);
  expect(
    await errorCode(
      reviseDecision(db, actorOf(beto), d.number, draft({ featureId }), d.revisionId),
    ),
  ).toBe('stale');
});

test('a decision in force cannot be edited', async () => {
  const d = await create({ approverIds: [ana.id] });
  await approve(db, actorOf(ana), d.number, d.revisionId);
  expect(
    await errorCode(
      reviseDecision(db, actorOf(beto), d.number, draft({ featureId }), d.revisionId),
    ),
  ).toBe('invalid');
});

test('only recorder, approvers and admins edit before it is in force', async () => {
  const d = await create({ approverIds: [ana.id] });
  expect(
    await errorCode(
      reviseDecision(db, actorOf(caio), d.number, draft({ featureId }), d.revisionId),
    ),
  ).toBe('forbidden');
});

test('a missing rationale can be suggested later without leaving force', async () => {
  const d = await create({ approverIds: [ana.id], rationale: null, participantIds: [caio.id] });
  await approve(db, actorOf(ana), d.number, d.revisionId);
  await acknowledge(db, actorOf(caio), d.number, d.revisionId);
  const p = await completeRationale(
    db,
    actorOf(caio, 'agent'),
    d.number,
    'Margem negativa',
    d.revisionId,
  );
  let view = await getDecision(db, d.number);
  expect(view.status).toBe('in_force');
  expect(view.current.rationale).toBeNull();
  expect(view.proposed?.rationale).toBe('Margem negativa');
  await approve(db, actorOf(ana), d.number, p.revisionId);
  view = await getDecision(db, d.number);
  expect(view.current.rationale).toBe('Margem negativa');
  expect(view.proposed).toBeNull();
  expect(view.participants[0]).toMatchObject({ seenRevision: 1 });
  expect(await errorCode(completeRationale(db, actorOf(caio), d.number, 'x', p.revisionId))).toBe(
    'invalid',
  );
});

test('a contested rationale suggestion is dropped and kept in history', async () => {
  const d = await create({ approverIds: [ana.id], rationale: null });
  await approve(db, actorOf(ana), d.number, d.revisionId);
  const p = await completeRationale(db, actorOf(caio), d.number, 'Chute', d.revisionId);
  const r = await contest(db, actorOf(ana), d.number, p.revisionId, 'Não foi por isso');
  expect(r.status).toBe('in_force');
  const view = await getDecision(db, d.number);
  expect(view.proposed).toBeNull();
  expect(view.current.id).toBe(d.revisionId);
  expect(view.history.map((h) => h.n).sort()).toEqual([1, 2]);
});

test('approver list: recorder until the first answer, then only an admin', async () => {
  const d = await create({ approverIds: [ana.id, caio.id] });
  expect(await errorCode(setApprovers(db, actorOf(ana), d.number, [ana.id]))).toBe('forbidden');
  await setApprovers(db, actorOf(beto), d.number, [ana.id, caio.id, beto.id]);
  await approve(db, actorOf(ana), d.number, d.revisionId);
  expect(await errorCode(setApprovers(db, actorOf(beto), d.number, [ana.id]))).toBe('forbidden');
  expect(
    await errorCode(
      reviseDecision(
        db,
        actorOf(beto),
        d.number,
        draft({ featureId, approverIds: [beto.id] }),
        d.revisionId,
      ),
    ),
  ).toBe('forbidden');
  await setApprovers(db, actorOf(admin), d.number, [ana.id]);
  expect((await getDecision(db, d.number)).status).toBe('in_force');
});

test('inactive people cannot be named approvers', async () => {
  const gone = await makePerson(db, { active: false });
  expect(await errorCode(create({ approverIds: [gone.id] }))).toBe('invalid');
});

test('redaction hides the field everywhere and never logs the text', async () => {
  const d = await create({ rationale: 'segredo zebra', approverIds: [ana.id] });
  const run = (who: typeof ana, reason: string) =>
    redactRevision(
      db,
      actorOf(who),
      { revisionId: d.revisionId, fields: ['rationale', 'sources'] },
      reason,
    );
  expect(await errorCode(run(ana, 'dado pessoal'))).toBe('forbidden');
  expect(await errorCode(run(admin, ' '))).toBe('invalid');
  await run(admin, 'dado pessoal');
  const view = await getDecision(db, d.number);
  expect(view.current).toMatchObject({
    rationale: null,
    sources: [],
    redactedFields: ['rationale', 'sources'],
  });
  const found = await db.execute(
    sql`select 1 from revisions where id = ${d.revisionId} and search @@ dt_query('zebra')`,
  );
  expect(found.length).toBe(0);
  const logs = JSON.stringify(await db.select().from(auditLog));
  expect(logs).toContain('dado pessoal');
  expect(logs).not.toContain('zebra');
});

test('metadata can change after approval', async () => {
  const other = await makeFeature(db, { name: 'Frete' });
  const d = await create({ approverIds: [ana.id] });
  await approve(db, actorOf(ana), d.number, d.revisionId);
  await updateMetadata(db, actorOf(caio), d.number, {
    featureId: other.id,
    squad: 'Loja',
    participantIds: [beto.id],
    links: [{ kind: 'pr', url: 'https://example.com/pr/1' }],
  });
  const view = await getDecision(db, d.number);
  expect(view).toMatchObject({ status: 'in_force', squad: 'Loja', feature: { name: 'Frete' } });
  expect(view.links).toEqual([{ kind: 'pr', url: 'https://example.com/pr/1' }]);
});

test('queue lists what each person owes', async () => {
  const eva = await makePerson(db, { name: 'Eva' });
  const d = await create({
    decidedBy: { personId: eva.id },
    rationale: null,
    participantIds: [caio.id],
  });
  let mine = await myQueue(db, eva.id);
  expect(mine.approve.map((x) => x.number)).toEqual([d.number]);
  expect(mine.rationale.map((x) => x.number)).toEqual([d.number]);
  await approve(db, actorOf(eva), d.number, d.revisionId);
  mine = await myQueue(db, eva.id);
  expect(mine.approve).toEqual([]);
  expect((await myQueue(db, caio.id)).acknowledge.map((x) => x.number)).toContain(d.number);
  await acknowledge(db, actorOf(caio), d.number, d.revisionId);
  expect((await myQueue(db, caio.id)).acknowledge.map((x) => x.number)).not.toContain(d.number);
});

test('timeline uses the decision date and flags when it is missing', async () => {
  const f = await makeFeature(db);
  await create({ featureId: f.id, title: 'Sem data', decidedOn: null });
  await create({
    featureId: f.id,
    title: 'Março',
    decidedOn: { date: '2026-03-01', precision: 'month' },
  });
  const line = await featureTimeline(db, f.id, 'UTC');
  expect(line.map((e) => [e.title, e.dateIsRecorded])).toEqual([
    ['Março', false],
    ['Sem data', true],
  ]);
});

test('invalid content is refused', async () => {
  const source = { kind: 'doc' as const, url: null, excerpt: 'x'.repeat(2001) };
  expect(await errorCode(create({ sources: [source] }))).toBe('invalid');
  expect(
    await errorCode(
      create({ sources: [{ ...source, excerpt: 'ok', url: 'javascript:alert(1)' }] }),
    ),
  ).toBe('invalid');
  expect(await errorCode(create({ title: ' ' }))).toBe('invalid');
  expect(await errorCode(create({ decidedOn: { date: '2026-02-31', precision: 'day' } }))).toBe(
    'invalid',
  );
  expect(await errorCode(getDecision(db, 999_999))).toBe('not_found');
});

test('a decision cannot be dated in the future, but tomorrow may be today elsewhere', () => {
  const on = (days: number) => ({
    title: 'Prazo de troca',
    featureId: 1,
    decidedOn: {
      date: new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10),
      precision: 'day',
    },
  });
  const day = (days: number) => parse(draftSchema.pick({ decidedOn: true }), on(days));
  expect(day(1).decidedOn?.precision).toBe('day');
  expect(() => day(3)).toThrow('decidedOn');
});
