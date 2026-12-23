import { beforeAll, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { needsFirstLink, operatorLink } from '../src/auth/links';
import { createSession, hash } from '../src/auth/sessions';
import type { Db } from '../src/db/client';
import { auditLog, entryLinks, people, sessions } from '../src/db/schema';
import { loadEnv } from '../src/env';
import { BASE, testApp, testEnv, webClient } from './http-support';
import { makePerson, testDb } from './support';

const NO_GOOGLE = { GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', ALLOWED_DOMAINS: '' };
const env = testEnv(NO_GOOGLE);
let db: Db;
let app: ReturnType<typeof testApp>;

beforeAll(async () => {
  db = await testDb();
  app = testApp(db, { env });
}, 120_000);

const open = (url: string) => app.request(url);
const enter = (url: string, name = '') =>
  app.request(url, {
    method: 'POST',
    headers: { origin: BASE },
    body: new URLSearchParams({ name }),
  });
const linkIn = (page: string) => /http:\/\/localhost:3000\/enter\/[\w-]{43}/.exec(page)?.[0] ?? '';

test('without Google keys people get in with links, and half of the keys is refused', () => {
  expect(env.signIn).toBe('link');
  expect(testEnv().signIn).toBe('google');
  expect(testEnv({ ...NO_GOOGLE, DEV_LOGIN: '1' }).signIn).toBe('dev');
  expect(() => testEnv({ GOOGLE_CLIENT_SECRET: '' })).toThrow('Set GOOGLE_CLIENT_ID');
  expect(() => loadEnv({ PUBLIC_URL: BASE })).toThrow();
  expect(() => testEnv({ TIMEZONE: 'Recife' })).toThrow('TIMEZONE');
});

test('the first administrator comes in from the server, and gives their name', async () => {
  const url = await operatorLink(db, env, ' Chefe@example.com ');
  // A chat app that previews the link does not spend it.
  for (let i = 0; i < 2; i++) expect(await (await open(url)).text()).toContain('chefe@example.com');
  const res = await enter(url, 'Chefe Silva');
  expect(res.headers.get('location')).toBe('/welcome');
  const cookie = res.headers.get('set-cookie')?.split(';')[0] ?? '';
  const page = await app.request(`${BASE}/admin/people`, { headers: { cookie } });
  expect(await page.text()).toContain('Chefe Silva');
  // Opening the same message again brings back whoever is in, and nobody else.
  expect((await app.request(url, { headers: { cookie } })).headers.get('location')).toBe('/');
  expect((await enter(url)).status).toBe(422);
  expect((await open(url)).status).toBe(422);
  expect(operatorLink(db, env, 'ninguem@example.com')).rejects.toThrow('was not invited');
});

test('each invited person gets their own link, shown once', async () => {
  const boss = await makePerson(db, { role: 'admin' });
  const web = await webClient(app, db, boss.id);
  const sent = await web.post('/admin/people', { csv: 'rita@example.com, Leo <leo@example.com>' });
  expect(sent.headers.get('cache-control')).toBe('no-store');
  const page = await sent.text();
  expect(page.match(/\/enter\/[\w-]{43}/g)).toHaveLength(2);
  expect(page).toContain('<a href="/admin/people" aria-current="page"');
  expect(await (await web.get('/admin/people')).text()).not.toContain('/enter/');
  const url = linkIn(page);
  // Not 'no-referrer': browsers would then hide where the form came from, and it would be refused.
  expect((await open(url)).headers.get('referrer-policy')).toBe('same-origin');
  const token = url.split('/').at(-1) ?? '';
  const [stored] = await db
    .select()
    .from(entryLinks)
    .where(eq(entryLinks.tokenHash, hash(token)));
  expect(stored?.usedAt).toBeNull();
  expect(JSON.stringify(stored)).not.toContain(token);
});

test('a new link replaces the old one, and an expired one is refused', async () => {
  const boss = await makePerson(db, { role: 'admin' });
  const nina = await makePerson(db, { name: 'Nina' });
  const web = await webClient(app, db, boss.id);
  const ask = async () =>
    linkIn(await (await web.post('/admin/people/link', { person: String(nina.id) })).text());
  const [first, second] = [await ask(), await ask()];
  expect((await enter(first)).status).toBe(422);
  await db
    .update(entryLinks)
    .set({ expiresAt: new Date(0) })
    .where(eq(entryLinks.personId, nina.id));
  expect((await enter(second)).status).toBe(422);
  const third = await ask();
  await db.update(people).set({ active: false }).where(eq(people.id, nina.id));
  expect((await enter(third)).status).toBe(422);
  const log = await db.select().from(auditLog).where(eq(auditLog.action, 'link'));
  expect(log.filter((l) => l.entityId === nina.id)).toHaveLength(3);
});

test('a manager lets newcomers in, but cannot get in as a colleague or an administrator', async () => {
  const gil = await makePerson(db, { role: 'manager' });
  const [fresh, active, boss] = [
    await makePerson(db),
    await makePerson(db),
    await makePerson(db, { role: 'admin' }),
  ];
  await createSession(db, active.id, 'web');
  const web = await webClient(app, db, gil.id);
  const ask = async (id: number) =>
    (await web.post('/admin/people/link', { person: String(id) })).status;
  expect(await ask(fresh.id)).toBe(200);
  expect(await ask(active.id)).toBe(403);
  expect(await ask(boss.id)).toBe(403);
  const member = await webClient(app, db, active.id);
  expect((await member.post('/admin/people/link', { person: '1' })).status).toBe(403);
});

test('a session in use is kept, and only where signing in again needs someone else', async () => {
  const p = await makePerson(db);
  const token = await createSession(db, p.id, 'web');
  const soon = new Date(Date.now() + 5 * 86_400_000);
  await db.update(sessions).set({ expiresAt: soon }).where(eq(sessions.personId, p.id));
  const visit = (to: ReturnType<typeof testApp>) =>
    to.request(`${BASE}/queue`, { headers: { cookie: `dt_session=${token}` } });
  expect((await visit(testApp(db))).headers.get('set-cookie')).toBeNull();
  expect((await visit(app)).headers.get('set-cookie')).toContain('dt_session=');
  const [row] = await db.select().from(sessions).where(eq(sessions.personId, p.id));
  expect(row?.expiresAt.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);
});

test('with Google there are no links, and without it there is no Google', async () => {
  expect((await testApp(db).request(`${BASE}/enter/x`)).status).toBe(302);
  expect((await app.request(`${BASE}/auth/google`)).status).toBe(302);
  expect(await (await app.request(`${BASE}/login`)).text()).toContain('Abra o link de entrada');
  const boss = await makePerson(db, { role: 'admin' });
  const web = await webClient(testApp(db), db, boss.id);
  expect((await web.post('/admin/people/link', { person: String(boss.id) })).status).toBe(422);
});

test('someone who is in brings in their phone by themselves, and only for a few minutes', async () => {
  const lia = await makePerson(db, { name: 'Lia', role: 'reader' });
  const web = await webClient(app, db, lia.id);
  expect(await (await web.get('/queue')).text()).toContain('href="/my-link"');
  expect(linkIn(await (await web.get('/my-link')).text())).toBe('');
  const made = await web.post('/my-link', {});
  expect(made.headers.get('cache-control')).toBe('no-store');
  const url = linkIn(await made.text());
  const [stored] = await db.select().from(entryLinks).where(eq(entryLinks.personId, lia.id));
  expect(stored?.expiresAt.getTime()).toBeLessThan(Date.now() + 16 * 60_000);
  const phone = (await enter(url)).headers.get('set-cookie')?.split(';')[0] ?? '';
  const page = await app.request(`${BASE}/queue`, { headers: { cookie: phone } });
  expect(await page.text()).toContain('Lia');
  // The computer stays in, and nobody gets a link without being in.
  expect((await web.get('/queue')).status).toBe(200);
  const outside = await app.request(`${BASE}/my-link`, {
    method: 'POST',
    headers: { origin: BASE },
  });
  expect(await outside.text()).not.toContain('/enter/');
  const google = await webClient(testApp(db), db, lia.id);
  expect((await google.post('/my-link', {})).status).toBe(404);
});

test('running setup again does not cancel a link still to open, nor offers one to who is in', async () => {
  const email = 'nova@example.com';
  const bia = await makePerson(db, { email });
  expect(await needsFirstLink(db, email)).toBe(true);
  const url = await operatorLink(db, env, email);
  expect(await needsFirstLink(db, email)).toBe(false);
  await db
    .update(entryLinks)
    .set({ expiresAt: new Date(0) })
    .where(eq(entryLinks.personId, bia.id));
  expect(await needsFirstLink(db, email)).toBe(true);
  expect((await enter(url)).status).toBe(422);
  await enter(await operatorLink(db, env, email));
  expect(await needsFirstLink(db, email)).toBe(false);
});
