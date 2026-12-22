import { beforeAll, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import type { Hono } from 'hono';
import { createSession } from '../src/auth/sessions';
import { dayOf } from '../src/dates';
import type { Db } from '../src/db/client';
import { auditLog, decisions, features } from '../src/db/schema';
import { canonicalCard } from '../src/decisions/cards';
import { getDecision } from '../src/decisions/read';
import { approve } from '../src/decisions/respond';
import { mergeFeatures } from '../src/taxonomy';
import { agentClient, BASE, testApp, testEnv } from './http-support';
import { actorOf, draft, makeFeature, makePerson, testDb } from './support';

let db: Db;
let app: Hono;
let ana: Awaited<ReturnType<typeof makePerson>>;
let call: Awaited<ReturnType<typeof agentClient>>;
let featureId: number;

beforeAll(async () => {
  db = await testDb();
  app = testApp(db);
  ana = await makePerson(db, { name: 'Ana' });
  featureId = (await makeFeature(db, { name: 'Cupom' })).id;
  call = await agentClient(app, db, ana.id);
}, 120_000);

test('no route lets an agent approve, contest, acknowledge or release', () => {
  const paths = app.routes.map((r) => r.path).filter((p) => p.startsWith('/api/'));
  expect(paths.length).toBeGreaterThan(8);
  expect(paths.filter((p) => /approve|contest|ack|retire|release/.test(p))).toEqual([]);
});

test('an agent records a decision, marked as recorded by an agent', async () => {
  const res = await call('POST', '/decisions', draft({ featureId, approverIds: [ana.id] }));
  expect(res.status).toBe(201);
  expect(res.body).toMatchObject({
    status: 'awaiting',
    url: `${BASE}/d/${res.body.number}`,
  });
  expect((await getDecision(db, res.body.number)).recordedVia).toBe('agent');
});

test('the same idempotency key records once', async () => {
  const headers = { 'idempotency-key': 'k-1' };
  const body = draft({ featureId, title: 'Uma vez' });
  const [a, b] = await Promise.all([
    call('POST', '/decisions', body, headers),
    call('POST', '/decisions', body, headers),
  ]);
  expect(a.body.number).toBe(b.body.number);
  const other = await call('POST', '/decisions', { ...body, title: 'Outra' }, headers);
  expect(other.status).toBe(422);
});

test('revise, complete the rationale, replace, revoke and link', async () => {
  const body = draft({ featureId, rationale: null, approverIds: [ana.id] });
  const a = (await call('POST', '/decisions', body)).body;
  const put = (base: number) =>
    call('PUT', `/decisions/${a.number}`, { ...body, title: 'Nova', baseRevisionId: base });
  const r = await put(a.revisionId);
  expect(r.status).toBe(200);
  expect((await put(a.revisionId)).status).toBe(409);
  await approve(db, actorOf(ana), a.number, r.body.revisionId);
  const why = await call('POST', `/decisions/${a.number}/rationale`, {
    rationale: 'Porque sim',
    baseRevisionId: r.body.revisionId,
  });
  expect(why.status).toBe(200);
  const b = await call('POST', `/decisions/${a.number}/supersede`, body);
  expect(b.status).toBe(201);
  expect(
    (await call('POST', `/decisions/${a.number}/revocation`, { reason: 'Mudou' })).status,
  ).toBe(200);
  const links = `/decisions/${b.body.number}/links`;
  expect((await call('POST', links, { kind: 'depends_on', to: a.number })).status).toBe(200);
  const pr = { kind: 'pr', url: 'https://example.com/pr/9' };
  expect((await call('POST', links, pr)).status).toBe(200);
  const view = (await call('GET', `/decisions/${b.body.number}`)).body;
  expect(view.links).toEqual([pr]);
  expect(view.related[0].number).toBe(a.number);
});

test('search, related, context and features', async () => {
  expect((await call('GET', '/me')).body).toMatchObject({ id: ana.id, name: 'Ana' });
  const found = await call('GET', `/decisions?q=cashback&featureId=${featureId}&status=awaiting`);
  expect(found.body.decisions.length).toBeGreaterThan(0);
  const related = await call('POST', '/related', { text: 'somar cupom e cashback', featureId });
  expect(related.body.decisions[0].why).toBe('same_feature');
  const ctx = (await call('GET', '/context')).body;
  expect(ctx.features[0].name).toBe('Cupom');
  const areaId = ctx.areas[0].id;
  const similar = await call('POST', '/features', { areaId, name: 'Cupons' });
  expect(similar.body.similar[0].name).toBe('Cupom');
});

test('errors have one shape and the right status', async () => {
  expect(await call('GET', '/decisions/99999')).toMatchObject({
    status: 404,
    body: { error: { code: 'not_found' } },
  });
  expect((await call('GET', '/decisions/abc')).status).toBe(422);
  expect((await call('POST', '/decisions', { title: 'x' })).status).toBe(422);
  expect((await call('GET', '/decisions?status=nope')).status).toBe(422);
  const bad = await app.request(`${BASE}/api/v1/me`);
  expect(bad.status).toBe(401);
  expect(await bad.json()).toMatchObject({ error: { code: 'unauthenticated' } });
});

test('each kind of session works only on its side', async () => {
  const web = await createSession(db, ana.id, 'web');
  const asApi = await app.request(`${BASE}/api/v1/me`, {
    headers: { authorization: `Bearer ${web}`, cookie: `dt_session=${web}` },
  });
  expect(asApi.status).toBe(401);
  const cli = await createSession(db, ana.id, 'cli');
  const asWeb = await app.request(`${BASE}/device`, { headers: { cookie: `dt_session=${cli}` } });
  expect(asWeb.status).toBe(302);
});

test('signing out ends the agent session', async () => {
  const mine = await agentClient(app, db, ana.id);
  expect((await mine('POST', '/logout')).status).toBe(200);
  expect((await mine('GET', '/me')).status).toBe(401);
});

const consultedOn = async (id: number) =>
  (await db.select().from(features).where(eq(features.id, id)))[0]?.consultedOn;
const today = () => dayOf(new Date(), testEnv().timezone);

test('looking a feature up marks the day and nothing about the person', async () => {
  const f = await makeFeature(db);
  const before = await db.$count(auditLog);
  const res = await call('POST', '/related', { text: 'cupom', featureId: f.id });
  expect(res.status).toBe(200);
  expect(await consultedOn(f.id)).toBe(today());
  expect(await db.$count(auditLog)).toBe(before);
});

test('a lookup without a feature, or with an unknown one, marks nothing and still answers', async () => {
  const f = await makeFeature(db);
  expect((await call('POST', '/related', { text: 'cupom' })).status).toBe(200);
  expect((await call('POST', '/related', { text: 'cupom', featureId: 999_999 })).status).toBe(200);
  expect(await consultedOn(f.id)).toBeNull();
});

test('a lookup of a merged feature marks the one that stayed', async () => {
  const [from, into] = [await makeFeature(db), await makeFeature(db)];
  const chefe = await makePerson(db, { role: 'admin' });
  await mergeFeatures(db, actorOf(chefe), from.id, into.id);
  await call('POST', '/related', { text: 'cupom', featureId: from.id });
  expect(await consultedOn(into.id)).toBe(today());
  expect(await consultedOn(from.id)).toBeNull();
});

const card = (url: string) => ({
  sources: [{ kind: 'card' as const, url, excerpt: 'Fica um cupom por pedido' }],
});
const saveCard = (url: string, extra = {}) =>
  call('POST', '/decisions', { ...draft({ featureId, ...card(url) }), ...extra });

test('the address of a card survives a new title, a comment link and a query', () => {
  const base = 'https://linear.app/acme/issue/ABC-12';
  for (const u of [
    `${base}/titulo-antigo`,
    `${base}/titulo-novo#comment-1a2b`,
    `${base}?x=1`,
    `${base}/`,
    'https://linear.app/acme/issue/abc-12/titulo',
  ])
    expect(canonicalCard(u)).toBe(base);
  expect(canonicalCard('https://Tracker.example.com/t/9/?a=1#b')).toBe(
    'https://tracker.example.com/t/9',
  );
});

test('a card already recorded is reported instead of recorded again', async () => {
  const base = 'https://linear.app/acme/issue/REP-1';
  const first = await saveCard(`${base}/titulo-antigo`);
  expect(first.status).toBe(201);
  const before = await db.$count(decisions);
  const again = await saveCard(`${base}/titulo-novo#comment-9f`);
  expect(again.status).toBe(200);
  expect(again.body.already).toEqual([
    {
      number: first.body.number,
      title: 'Cupom não acumula com cashback',
      status: 'awaiting',
      url: `${BASE}/d/${first.body.number}`,
    },
  ]);
  expect(await db.$count(decisions)).toBe(before);
  expect((await saveCard(base, { confirmedRepeat: true })).status).toBe(201);
});

test('two agents importing the same card at once record it once', async () => {
  const url = 'https://linear.app/acme/issue/RACE-1';
  const results = await Promise.all([saveCard(url), saveCard(url), saveCard(url)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 200, 201]);
});

test('a card attached with link_decision counts too', async () => {
  const url = 'https://linear.app/acme/issue/LNK-1';
  const d = await call('POST', '/decisions', draft({ featureId }));
  await call('POST', `/decisions/${d.body.number}/links`, { kind: 'card', url });
  expect((await saveCard(`${url}/titulo`)).body.already[0].number).toBe(d.body.number);
  const byLink = draft({ featureId, links: [{ kind: 'card', url }] });
  expect((await call('POST', '/decisions', byLink)).body.already).toHaveLength(1);
});

test('ABC-1 is not ABC-12', async () => {
  expect((await saveCard('https://linear.app/acme/issue/NUM-12')).status).toBe(201);
  expect((await saveCard('https://linear.app/acme/issue/NUM-1')).status).toBe(201);
});

test('a card is not brought in twice by replacing the same decision again', async () => {
  const url = 'https://linear.app/acme/issue/SUP-1';
  const old = (await saveCard(`${url}/antigo`, { approverIds: [ana.id] })).body;
  await approve(db, actorOf(ana), old.number, old.revisionId);
  const replace = (extra = {}) =>
    call('POST', `/decisions/${old.number}/supersede`, {
      ...draft({ featureId, ...card(`${url}/novo`) }),
      ...extra,
    });
  // Citing the card of the decision being replaced is expected.
  const next = await replace();
  expect(next.status).toBe(201);
  const again = await replace();
  expect(again.status).toBe(200);
  expect(again.body.already).toMatchObject([{ number: next.body.number }]);
  expect((await replace({ confirmedRepeat: true })).status).toBe(201);
});
