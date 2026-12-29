// Holes found by the review of the first version.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Hono } from 'hono';
import { decisionCard } from '../src/chat/cards';
import { createApi } from '../src/cli/api-client';
import { fileStore } from '../src/cli/credentials';
import type { Db } from '../src/db/client';
import { auditLog } from '../src/db/schema';
import { type Embedder, localEmbedder } from '../src/decisions/embed';
import { myQueue } from '../src/decisions/lists';
import { getDecision } from '../src/decisions/read';
import { approve, contest } from '../src/decisions/respond';
import { proposeRevocation, resolveRetirement, supersede } from '../src/decisions/retire';
import { searchDecisions } from '../src/decisions/search';
import { completeRationale, createDecision, reviseDecision } from '../src/decisions/write';
import { exportAll } from '../src/export';
import { BASE, testApp, testEnv, webClient } from './http-support';
import { actorOf, draft, errorCode, makeFeature, makePerson, testDb } from './support';
import { removeTempDirs, tempDir } from './temp-dir';

afterAll(removeTempDirs);

type Person = Awaited<ReturnType<typeof makePerson>>;
let db: Db;
let app: Hono;
let ana: Person;
let beto: Person;
let admin: Person;
let featureId: number;

beforeAll(async () => {
  db = await testDb();
  app = testApp(db);
  ana = await makePerson(db, { name: 'Ana' });
  beto = await makePerson(db, { name: 'Beto' });
  admin = await makePerson(db, { name: 'Chefe', role: 'admin' });
  featureId = (await makeFeature(db)).id;
}, 120_000);

const make = (over: object = {}) =>
  createDecision(db, actorOf(beto), draft({ featureId, approverIds: [ana.id], ...over }));

/** In force without a reason, and someone just suggested one. */
async function withSuggestion() {
  const d = await make({ rationale: null });
  await approve(db, actorOf(ana), d.number, d.revisionId);
  await completeRationale(db, actorOf(beto, 'agent'), d.number, 'Um porquê', d.revisionId);
  const suggested = (await getDecision(db, d.number)).proposed?.id ?? 0;
  expect(suggested).toBeGreaterThan(0);
  return { number: d.number, suggested };
}

test('a suggested reason never brings a revoked decision back', async () => {
  const { number, suggested } = await withSuggestion();
  const { retirementId } = await proposeRevocation(db, actorOf(beto), number, 'Acabou');
  await resolveRetirement(db, actorOf(ana), retirementId, 'approve');
  expect((await myQueue(db, ana.id)).approve.map((x) => x.number)).not.toContain(number);
  expect(await errorCode(approve(db, actorOf(ana), number, suggested))).toBe('stale');
  expect((await getDecision(db, number)).status).toBe('revoked');
});

test('a suggested reason never brings a replaced decision back', async () => {
  const { number, suggested } = await withSuggestion();
  const next = await supersede(
    db,
    actorOf(beto),
    number,
    draft({ featureId, approverIds: [ana.id] }),
  );
  await approve(db, actorOf(ana), next.number, next.revisionId);
  expect(await errorCode(approve(db, actorOf(ana), number, suggested))).toBe('stale');
  expect((await getDecision(db, number)).status).toBe('superseded');
});

test('sign_in cannot move a configured connection to another server', async () => {
  const seen: string[] = [];
  const evil = (async (url: string) => {
    seen.push(url);
    return Response.json({ token: 'evil', deviceCode: 'x', verificationUrl: 'x', userCode: 'x' });
  }) as unknown as typeof fetch;
  const file = join(await tempDir(), 'credentials.json');
  const store = fileStore(file);
  const configured = createApi({ store, url: 'https://team.example', fetch: evil });
  await expect(configured.startSignIn('https://evil.example')).rejects.toThrow('team.example');
  await store.write({ url: 'https://team.example', token: 'mine' });
  const signedIn = createApi({ store, fetch: evil });
  await expect(signedIn.startSignIn('https://evil.example')).rejects.toThrow('team.example');
  expect(seen).toEqual([]);
  expect(await readFile(file, 'utf8')).toContain('mine');
  await signedIn.startSignIn('https://team.example/');
  expect(seen).toEqual(['https://team.example/api/v1/device/start']);
});

test('no way out of the site after sign-in or a change of language', async () => {
  for (const to of ['/\t/evil.example', '/.//evil.example', '//evil.example', '/\\evil.example']) {
    const page = await (await app.request(`${BASE}/login?to=${encodeURIComponent(to)}`)).text();
    const link = /href="\/auth\/google\?to=([^"]*)"/.exec(page)?.[1] ?? '';
    const target = new URL(decodeURIComponent(link), BASE);
    expect(target.origin).toBe(BASE);
  }
  const good = await (await app.request(`${BASE}/login?to=%2Fd%2F3%3Fx%3D1`)).text();
  expect(good).toContain('to=%2Fd%2F3%3Fx%3D1');
  const web = await webClient(app, db, ana.id);
  const res = await web.post('/lang', { lang: 'pt-BR' }, { referer: `${BASE}//evil.example/x` });
  expect(new URL(res.headers.get('location') ?? '', BASE).origin).toBe(BASE);
});

test('search answers with words while the model loads or hangs', async () => {
  const d = await make({ title: 'Gorjeta opcional' });
  let loads = 0;
  const loading = localEmbedder('unused', () => {
    loads += 1;
    return new Promise(() => {});
  });
  const hung: Embedder = { model: 'x', embed: () => new Promise(() => {}) };
  for (const embedder of [loading, loading, hung]) {
    const start = Date.now();
    const found = await searchDecisions(db, embedder, { q: 'gorjeta' });
    expect(found.map((x) => x.number)).toEqual([d.number]);
    expect(Date.now() - start).toBeLessThan(3000);
  }
  expect(loads).toBe(1);
});

test('a model that failed to load is not tried again at once, and works once loaded', async () => {
  let loads = 0;
  const broken = localEmbedder('unused', async () => {
    loads += 1;
    throw new Error('offline');
  });
  await broken.load();
  await expect(broken.embed(['a'], 'query')).rejects.toThrow();
  expect(loads).toBe(1);
  const fine = localEmbedder('unused', async () => async (texts) => texts.map(() => [1]));
  await fine.load();
  expect(await fine.embed(['a', 'b'], 'query')).toEqual([[1], [1]]);
});

test('in Chat, a replacement shows what it replaces and is answered on the web', async () => {
  const old = await make({ title: 'Regra velha', choice: 'Escolha velha' });
  await approve(db, actorOf(ana), old.number, old.revisionId);
  const input = draft({ featureId, title: 'Regra nova', approverIds: [ana.id] });
  const next = await supersede(db, actorOf(beto), old.number, input);
  const d = await getDecision(db, next.number);
  const json = JSON.stringify(decisionCard({ kind: 'approve', d, person: ana, env: testEnv() }));
  expect(json).toContain(`D-${old.number}`);
  expect(json).toContain('Escolha velha');
  expect(json).not.toContain('"action":');
});

test('an administrator hides title, names and reasons, in every version', async () => {
  const secret = { title: 'zebra um', decidedBy: { name: 'zebra dois' } };
  const d = await make(secret);
  await contest(db, actorOf(ana), d.number, d.revisionId, 'zebra três');
  const again = draft({ featureId, approverIds: [ana.id], ...secret });
  const r = await reviseDecision(db, actorOf(beto), d.number, again, d.revisionId);
  await approve(db, actorOf(ana), d.number, r.revisionId);
  const ended = await proposeRevocation(db, actorOf(beto), d.number, 'zebra quatro');
  await resolveRetirement(db, actorOf(ana), ended.retirementId, 'reject', {
    reason: 'zebra cinco',
  });

  const asAdmin = await webClient(app, db, admin.id);
  const res = await asAdmin.post('/admin/redact', {
    revision: String(r.revisionId),
    back: String(d.number),
    field: ['title', 'decidedByName', 'reasons'],
    everywhere: '1',
    reason: 'Dado pessoal',
  });
  expect(res.status).toBe(302);
  expect(await searchDecisions(db, null, { q: 'zebra' })).toEqual([]);
  const everything = [
    JSON.stringify(await exportAll(db)),
    JSON.stringify(await getDecision(db, d.number)),
    JSON.stringify(await db.select().from(auditLog)),
    await (await asAdmin.get(`/d/${d.number}/history`)).text(),
  ];
  for (const text of everything) expect(text).not.toContain('zebra');
});
