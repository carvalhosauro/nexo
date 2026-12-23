import { beforeAll, expect, test } from 'bun:test';
import type { Db } from '../src/db/client';
import { approve } from '../src/decisions/respond';
import { createDecision } from '../src/decisions/write';
import { listPeople } from '../src/people';
import { listContext } from '../src/taxonomy';
import { testApp, webClient } from './http-support';
import { actorOf, draft, makeFeature, makePerson, testDb } from './support';

type Person = Awaited<ReturnType<typeof makePerson>>;
type Web = Awaited<ReturnType<typeof webClient>>;
let db: Db;
let ana: Person;
let asBeto: Web;
let asChefe: Web;

beforeAll(async () => {
  db = await testDb();
  const app = testApp(db);
  ana = await makePerson(db, { name: 'Ana' });
  const beto = await makePerson(db, { name: 'Beto' });
  const chefe = await makePerson(db, { name: 'Chefe', role: 'admin' });
  asBeto = await webClient(app, db, beto.id);
  asChefe = await webClient(app, db, chefe.id);
}, 120_000);

/** A decision in force, approved by Ana. */
async function inForce(over: Partial<Parameters<typeof draft>[0]> = {}) {
  const featureId = (await makeFeature(db)).id;
  const input = draft({ approverIds: [ana.id], ...over, featureId });
  const d = await createDecision(db, actorOf(ana), input);
  await approve(db, actorOf(ana), d.number, d.revisionId);
  return d;
}

test('admins import people and areas, merge features and hide text', async () => {
  const people = await asChefe.post('/admin/people', {
    csv: 'email;nome\nnova@example.com;"Silva; Nova"\r\nana2@example.com;Ana Dois',
  });
  expect(people.status).toBe(302);
  expect((await listPeople(db, 'nova@')).map((p) => p.name)).toEqual(['Silva; Nova']);
  await asChefe.post('/areas', { names: 'Delivery\nEstoque\n\n' });
  const areas = (await listContext(db)).areas.map((a) => a.name);
  expect(areas).toContain('Delivery');
  expect(areas).toContain('Estoque');
  const [a, b] = [await makeFeature(db), await makeFeature(db)];
  await asChefe.post(`/f/${a.id}/merge`, { into: String(b.id) });
  expect((await listContext(db)).features.map((f) => f.id)).not.toContain(a.id);
  const d = await inForce({ rationale: 'cpf 123' });
  expect(await (await asChefe.get(`/d/${d.number}/history`)).text()).toContain('/admin/redact');
  const hide = { revision: String(d.revisionId), field: 'rationale', back: String(d.number) };
  expect((await asChefe.post('/admin/redact', { ...hide, reason: '' })).status).toBe(422);
  expect((await asChefe.post('/admin/redact', { ...hide, reason: 'Dado pessoal' })).status).toBe(
    302,
  );
  const page = await (await asBeto.get(`/d/${d.number}`)).text();
  expect(page).toContain('ocultado por um administrador');
});

test('administration is closed to members', async () => {
  const f = await makeFeature(db);
  for (const p of ['/admin/people', `/f/${f.id}/edit`]) {
    expect((await asBeto.get(p)).status).toBe(403);
    expect((await asBeto.post(p, { name: 'X', area: String(f.areaId) })).status).toBe(403);
    expect((await asChefe.get(p)).status).toBe(200);
  }
  for (const p of ['/areas', `/areas/${f.areaId}`, `/areas/${f.areaId}/remove`]) {
    expect((await asBeto.post(p, { names: 'X', name: 'X' })).status).toBe(403);
  }
  expect((await asBeto.post('/admin/redact', { revision: '1' })).status).toBe(403);
  expect(await (await asBeto.get('/')).text()).not.toContain('/admin/people');
});

test('loss of access, merges and redactions have a confirmation prompt', async () => {
  const people = await (await asChefe.get('/admin/people')).text();
  expect(people).toContain('data-confirm="Desativar o acesso de Ana?"');
  expect(people).toContain('data-confirm="Remover as permissões de administrador de Chefe?"');
  expect(people).toContain('aria-labelledby="question"');
  const f = await makeFeature(db, { name: 'Troco' });
  await makeFeature(db);
  const edit = await (await asChefe.get(`/f/${f.id}/edit`)).text();
  expect(edit).toContain('data-confirm="Juntar Troco com a feature escolhida?');
  const d = await inForce();
  const history = await (await asChefe.get(`/d/${d.number}/history`)).text();
  expect(history).toContain('data-confirm="Ocultar os campos selecionados em definitivo?"');
});
