import { beforeAll, expect, test } from 'bun:test';
import { createSession } from '../src/auth/sessions';
import type { Db } from '../src/db/client';
import { approve } from '../src/decisions/respond';
import { createDecision } from '../src/decisions/write';
import { listPeople } from '../src/people';
import { BASE, testApp, testEnv, webClient } from './http-support';
import { actorOf, draft, makeFeature, makePerson, testDb } from './support';

let db: Db;
let app: ReturnType<typeof testApp>;
const env = testEnv({ DEV_LOGIN: '1', PLUGIN_REPO: 'acme/nexo' });

beforeAll(async () => {
  db = await testDb();
  app = testApp(db, { env });
}, 120_000);

const text = async (res: Response | Promise<Response>) => (await res).text();
const signIn = (email: string, to = '/') =>
  app.request(`${BASE}/auth/dev`, {
    method: 'POST',
    headers: { origin: BASE },
    body: new URLSearchParams({ email, to }),
  });

test('the first sign-in leads to the welcome page until it is dismissed', async () => {
  const first = await signIn('nova@example.com');
  expect(first.headers.get('location')).toBe('/welcome');
  const cookie = first.headers.get('set-cookie')?.split(';')[0] ?? '';
  const done = await app.request(`${BASE}/welcome`, {
    method: 'POST',
    headers: { origin: BASE, cookie },
  });
  expect(done.headers.get('location')).toBe('/');
  expect((await signIn('nova@example.com')).headers.get('location')).toBe('/');
});

test('a link someone sent opens where it points, even the first time', async () => {
  const res = await signIn('apressada@example.com', '/queue');
  expect(res.headers.get('location')).toBe('/queue');
});

test('the steps follow the profile and what was already done', async () => {
  const member = await makePerson(db, { name: 'Ana', role: 'member' });
  const asMember = await webClient(app, db, member.id);
  const before = await text(asMember.get('/welcome'));
  expect(before).toContain('Olá, Ana');
  expect(before).toContain('/plugin marketplace add acme/nexo');
  expect(before).toContain('0 de 2');
  expect(before).not.toContain('/admin/');
  await createSession(db, member.id, 'cli');
  const featureId = (await makeFeature(db, { area: 'Pagamentos' })).id;
  const input = draft({ featureId, approverIds: [member.id] });
  const d = await createDecision(db, actorOf(member), input);
  await approve(db, actorOf(member), d.number, d.revisionId);
  const after = await text(asMember.get('/welcome'));
  expect(after).toContain('2 de 2');
  expect(after).toContain('Pagamentos');

  const reader = await makePerson(db, { name: 'Lia', role: 'reader' });
  const seen = await text((await webClient(app, db, reader.id)).get('/welcome'));
  expect(seen).toContain('Leitor');
  expect(seen).not.toContain('/plugin marketplace');
  expect(seen).not.toContain('href="/new"');

  const manager = await makePerson(db, { name: 'Gil', role: 'manager' });
  const plan = await text((await webClient(app, db, manager.id)).get('/welcome'));
  expect(plan).toContain('/features#new-area');
  expect(plan).toContain('/admin/people');
});

test('home reminds of the steps left, until dismissed', async () => {
  const p = await makePerson(db, { name: 'Bia', role: 'member' });
  const web = await webClient(app, db, p.id);
  expect(await text(web.get('/'))).toContain('class="starter"');
  await web.post('/welcome');
  expect(await text(web.get('/'))).not.toContain('class="starter"');
});

test('readers see no way to write', async () => {
  const author = await makePerson(db, { name: 'Autora' });
  const featureId = (await makeFeature(db)).id;
  const input = draft({ featureId, approverIds: [author.id] });
  const d = await createDecision(db, actorOf(author), input);
  await approve(db, actorOf(author), d.number, d.revisionId);
  const reader = await makePerson(db, { name: 'Leo', role: 'reader' });
  const web = await webClient(app, db, reader.id);
  for (const path of ['/', '/?q=zzzz', '/features', `/f/${featureId}`, `/d/${d.number}`]) {
    const page = await text(web.get(path));
    expect(page).not.toContain('href="/new');
    expect(page).not.toContain('/supersede"');
    expect(page).not.toContain('/metadata"');
    expect(page).not.toContain('/revoke"');
  }
  for (const path of ['/new', `/d/${d.number}/supersede`, `/d/${d.number}/edit`]) {
    expect((await web.get(path)).status).toBe(403);
  }
  expect((await web.post('/new', { title: 'X', feature: String(featureId) })).status).toBe(403);
});

test('managers invite with a profile, and get a message ready to send', async () => {
  const manager = await makePerson(db, { name: 'Gestora', role: 'manager' });
  const web = await webClient(app, db, manager.id);
  const page = await text(web.get('/admin/people'));
  expect(page).toContain(`${BASE}`);
  expect(page).not.toContain('value="admin"');
  expect(page).not.toContain('name="active"');
  expect(page).not.toContain('/admin/export');
  const csv = 'Rita Lima <rita@example.com>, caio@example.com\nduda@example.com;Duda';
  const sent = await web.post('/admin/people', { csv, role: 'reader' });
  expect(sent.headers.get('location')).toBe('/admin/people?done=done.invited');
  const found = await listPeople(db);
  expect(found.find((p) => p.email === 'rita@example.com')).toMatchObject({
    name: 'Rita Lima',
    role: 'reader',
  });
  expect(found.some((p) => p.email === 'caio@example.com')).toBe(true);
  expect(found.find((p) => p.email === 'duda@example.com')?.name).toBe('Duda');
  expect(await text(web.get('/admin/people'))).toContain('ainda não entrou');
  expect((await web.get('/admin/export')).status).toBe(403);
  expect((await web.post('/admin/people', { person: '1', role: 'reader' })).status).toBe(403);
});

test('an address that could never sign in is refused, keeping what was typed', async () => {
  const boss = await makePerson(db, { name: 'Chefe', role: 'admin' });
  const web = await webClient(app, db, boss.id);
  const res = await web.post('/admin/people', { csv: 'ok@example.com\nfora@outra.test' });
  expect(res.status).toBe(422);
  const page = await res.text();
  expect(page).toContain('fora@outra.test');
  expect(page).toContain('role="alert"');
  expect((await listPeople(db)).some((p) => p.email === 'ok@example.com')).toBe(false);
  expect((await web.post('/admin/people', { csv: 'sem arroba' })).status).toBe(422);
});
