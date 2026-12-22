import { beforeAll, expect, test } from 'bun:test';
import { unzipSync } from 'fflate';
import type { Hono } from 'hono';
import { connect, type Db, migrate } from '../src/db/client';
import { redactRevision } from '../src/decisions/redact';
import { approve, contest } from '../src/decisions/respond';
import { supersede } from '../src/decisions/retire';
import { createDecision, reviseDecision } from '../src/decisions/write';
import { exportAll } from '../src/export';
import { testApp, webClient } from './http-support';
import { actorOf, draft, emptyDb, makeFeature, makePerson, testDb } from './support';

let db: Db;
let app: Hono;
let ana: Awaited<ReturnType<typeof makePerson>>;
let chefe: Awaited<ReturnType<typeof makePerson>>;
let number: number;
let next: number;

beforeAll(async () => {
  db = await testDb();
  app = testApp(db);
  ana = await makePerson(db, { name: 'Ana', chatUser: 'users/77', chatSpace: 'spaces/88' });
  chefe = await makePerson(db, { name: 'Chefe', role: 'admin' });
  const featureId = (await makeFeature(db, { name: 'Cupom' })).id;
  const base = draft({ featureId, approverIds: [ana.id] });
  const secret = { ...base, rationale: 'SEGREDO do cliente', sources: [] };
  const d = await createDecision(db, actorOf(ana), secret);
  number = d.number;
  await contest(db, actorOf(ana), number, d.revisionId, 'Falta o jurídico');
  await redactRevision(
    db,
    actorOf(chefe),
    { revisionId: d.revisionId, fields: ['rationale'] },
    'Dado pessoal',
  );
  const r = await reviseDecision(db, actorOf(ana), number, base, d.revisionId);
  await approve(db, actorOf(ana), number, r.revisionId);
  next = (await supersede(db, actorOf(ana), number, { ...base, title: 'Regra / nova: "já"' }))
    .number;
}, 120_000);

test('every revision, answer and link leaves, and nothing private does', async () => {
  const { json } = await exportAll(db);
  const d = json.decisions.find((x) => x.number === number);
  expect(d?.revisions.map((r) => r.responses.map((x) => x.kind))).toEqual([
    ['contest'],
    ['approve'],
  ]);
  expect(d?.revisions[0]?.redactedFields).toEqual(['rationale']);
  expect(d?.approverIds).toEqual([ana.id]);
  expect(json.retirements).toMatchObject([{ decisionId: number, successorId: next }]);
  expect(json.people.map((p) => p.name)).toEqual(['Ana', 'Chefe']);
  const all = JSON.stringify(json);
  for (const no of ['SEGREDO', 'users/77', 'spaces/88', 'tokenHash', 'embedding']) {
    expect(all).not.toContain(no);
  }
});

test('one readable file per decision, with its whole history', async () => {
  const { markdown } = await exportAll(db);
  expect(markdown.map((f) => f.path)).toEqual([
    `decisoes/D-${number}-cupom-nao-acumula-com-cashback.md`,
    `decisoes/D-${next}-regra-nova-ja.md`,
  ]);
  const body = markdown[0]?.body ?? '';
  expect(body).toStartWith(`# D-${number}: Cupom não acumula com cashback`);
  for (const part of [
    'Falta o jurídico',
    'Margem negativa em pedidos pequenos',
    'ocultado por um administrador',
    'se somar os dois',
    '12/03/2026',
  ]) {
    expect(body).toContain(part);
  }
  expect(body).not.toContain('SEGREDO');
});

test('only an administrator downloads the zip', async () => {
  expect((await (await webClient(app, db, ana.id)).get('/admin/export')).status).toBe(403);
  const res = await (await webClient(app, db, chefe.id)).get('/admin/export');
  expect(res.status).toBe(200);
  expect(res.headers.get('content-disposition')).toMatch(/attachment; filename="decisions-.*zip"/);
  const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
  expect(Object.keys(files)).toHaveLength(3);
  const json = JSON.parse(new TextDecoder().decode(files['decisions.json']));
  expect(json.format).toBe(1);
});

test('the downloaded markdown uses the interface language and preserves the decision text', async () => {
  const client = await webClient(app, db, chefe.id);
  const res = await client.get('/admin/export', { 'accept-language': 'en-GB' });
  const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
  const body = new TextDecoder().decode(
    files[`decisoes/D-${number}-cupom-nao-acumula-com-cashback.md`],
  );
  for (const part of [
    '## Version 2',
    '### Why',
    'Mar 12, 2026',
    'hidden by an administrator',
    'Margem negativa em pedidos pequenos',
  ]) {
    expect(body).toContain(part);
  }
  expect(body).not.toContain('SEGREDO');
});

test('health follows the database', async () => {
  expect((await app.request('/healthz')).status).toBe(200);
  const gone = connect('postgres://x:x@127.0.0.1:1/none');
  expect((await testApp(gone.db).request('/healthz')).status).toBe(503);
});

test('servers starting together migrate once', async () => {
  const url = await emptyDb();
  const servers = Array.from({ length: 4 }, () => connect(url));
  await Promise.all(servers.map((s) => migrate(s.db)));
  await Promise.all(servers.map((s) => s.close()));
});
