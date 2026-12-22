import { beforeAll, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { createSession, readSession } from '../src/auth/sessions';
import type { Db } from '../src/db/client';
import { deviceCodes, people, sessions } from '../src/db/schema';
import { loadEnv } from '../src/env';
import { BASE, testApp, webClient } from './http-support';
import { makePerson, testDb } from './support';

let db: Db;
let key: CryptoKeyPair;

beforeAll(async () => {
  db = await testDb();
  key = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
}, 120_000);

const b64 = (value: string | ArrayBuffer) => Buffer.from(value as string).toString('base64url');

async function idToken(claims: object) {
  const now = Math.floor(Date.now() / 1000);
  const input = `${b64(JSON.stringify({ alg: 'RS256', kid: 'k1' }))}.${b64(
    JSON.stringify({
      iss: 'https://accounts.google.com',
      aud: 'client-id',
      iat: now,
      exp: now + 600,
      email_verified: true,
      hd: 'example.com',
      ...claims,
    }),
  )}`;
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key.privateKey,
    new TextEncoder().encode(input),
  );
  return `${input}.${Buffer.from(signature).toString('base64url')}`;
}

/** Goes through the whole sign-in with a fake Google. */
async function signIn(claims: object, opts: { state?: string; tamper?: boolean } = {}) {
  let nonce = '';
  const fetchFake = (async (url: string | URL | Request) => {
    if (String(url).includes('/certs')) {
      const jwk = await crypto.subtle.exportKey('jwk', key.publicKey);
      return Response.json({ keys: [{ ...jwk, kid: 'k1' }] });
    }
    const token = await idToken({ nonce, ...claims });
    return Response.json({ id_token: opts.tamper ? `${token.slice(0, -6)}AAAAAA` : token });
  }) as typeof fetch;
  const app = testApp(db, { fetch: fetchFake });
  const start = await app.request(`${BASE}/auth/google?to=/queue`);
  const url = new URL(start.headers.get('location') ?? '');
  nonce = url.searchParams.get('nonce') ?? '';
  const state = opts.state ?? url.searchParams.get('state');
  return app.request(`${BASE}/auth/google/callback?code=c&state=${state}`, {
    headers: { cookie: (start.headers.get('set-cookie') ?? '').split(';')[0] ?? '' },
  });
}

const byEmail = async (email: string) =>
  (await db.select().from(people).where(eq(people.email, email)))[0];

test('sign-in creates the person and goes back to the asked page', async () => {
  const res = await signIn({ email: 'Nova@example.com', name: 'Nova' });
  expect(res.status).toBe(302);
  expect(res.headers.get('location')).toBe('/queue');
  expect(res.headers.get('set-cookie')).toContain('HttpOnly');
  expect(await byEmail('nova@example.com')).toMatchObject({ name: 'Nova', role: 'member' });
});

test('invited people keep their record, and configured e-mails become admins', async () => {
  const invited = await makePerson(db, { email: 'chefe@example.com', name: 'Convite' });
  await signIn({ email: 'chefe@example.com', name: 'Chefe' });
  expect(await byEmail('chefe@example.com')).toMatchObject({ id: invited.id, role: 'admin' });
});

test('sign-in is refused without creating anyone', async () => {
  const cases: [string, object, object?][] = [
    ['a@outra.com', { hd: 'outra.com' }],
    ['b@example.com', { hd: undefined }],
    ['c@example.com', { email_verified: false }],
    ['d@example.com', { aud: 'someone-else' }],
    ['e@example.com', { exp: 1 }],
    ['f@example.com', { nonce: 'other' }],
    ['g@example.com', {}, { state: 'wrong' }],
    ['h@example.com', {}, { tamper: true }],
  ];
  for (const [email, claims, opts] of cases) {
    const res = await signIn({ email, name: 'X', ...claims }, opts);
    expect([email, res.status]).toEqual([email, 403]);
    expect(await byEmail(email)).toBeUndefined();
  }
});

test('inactive people cannot sign in', async () => {
  await makePerson(db, { email: 'saiu@example.com', active: false });
  expect((await signIn({ email: 'saiu@example.com', name: 'X' })).status).toBe(403);
});

test('sessions: hashed, expiring, revocable, and dead for inactive people', async () => {
  const p = await makePerson(db);
  const token = await createSession(db, p.id, 'web');
  const rows = await db.select().from(sessions).where(eq(sessions.personId, p.id));
  expect(JSON.stringify(rows)).not.toContain(token);
  const days = ((rows[0]?.expiresAt.getTime() ?? 0) - Date.now()) / 86_400_000;
  expect(Math.round(days)).toBe(30);
  expect((await readSession(db, token))?.person.id).toBe(p.id);
  await db
    .update(sessions)
    .set({ expiresAt: new Date(0) })
    .where(eq(sessions.personId, p.id));
  expect(await readSession(db, token)).toBeNull();
  const other = await createSession(db, p.id, 'cli');
  await db.update(people).set({ active: false }).where(eq(people.id, p.id));
  expect(await readSession(db, other)).toBeNull();
});

test('device flow: confirmed in the browser, used once', async () => {
  const p = await makePerson(db);
  const app = testApp(db);
  const post = async (path: string, body: object) => {
    const res = await app.request(`${BASE}/api/v1/device/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Record<string, string> };
  };
  const { body: started } = await post('start', {});
  const { deviceCode = '', userCode = '' } = started;
  expect(started.verificationUrl).toBe(`${BASE}/device?code=${userCode}`);
  expect((await post('poll', { deviceCode })).body).toEqual({ pending: true } as never);

  const anonymous = await app.request(`${BASE}/device?code=${userCode}`);
  expect(anonymous.headers.get('location')).toContain('/login');
  const web = await webClient(app, db, p.id);
  expect(await (await web.get(`/device?code=${userCode}`)).text()).toContain(userCode);
  expect((await web.post('/device', { code: userCode })).status).toBe(200);

  const { body: done } = await post('poll', { deviceCode });
  expect(await readSession(db, done.token ?? '')).toMatchObject({ kind: 'cli' });
  expect((await post('poll', { deviceCode })).status).toBe(422);
});

test('an expired device code gives nothing', async () => {
  const app = testApp(db);
  const res = await app.request(`${BASE}/api/v1/device/start`, { method: 'POST' });
  const { deviceCode, userCode } = (await res.json()) as Record<string, string>;
  await db.update(deviceCodes).set({ expiresAt: new Date(0) });
  const web = await webClient(app, db, (await makePerson(db)).id);
  expect((await web.post('/device', { code: userCode ?? '' })).status).toBe(422);
  const poll = await app.request(`${BASE}/api/v1/device/poll`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ deviceCode }),
  });
  expect(poll.status).toBe(422);
});

test('forms from another site are refused', async () => {
  const web = await webClient(testApp(db), db, (await makePerson(db)).id);
  const res = await web.post('/auth/logout', {}, { origin: 'https://evil.example' });
  expect(res.status).toBe(403);
});

test('return address must be a local path', async () => {
  const app = testApp(db);
  for (const to of ['https://evil.example', '//evil.example', '/\\evil.example', 'x']) {
    const res = await app.request(`${BASE}/auth/google?to=${encodeURIComponent(to)}`);
    expect(decodeURIComponent(res.headers.get('set-cookie') ?? '')).not.toContain('evil');
  }
});

test('dev login never runs in production', () => {
  const env = {
    DATABASE_URL: 'x',
    PUBLIC_URL: BASE,
    ALLOWED_DOMAINS: 'example.com',
    DEV_LOGIN: '1',
  };
  expect(loadEnv(env).devLogin).toBe(true);
  expect(() => loadEnv({ ...env, NODE_ENV: 'production' })).toThrow('DEV_LOGIN');
  expect(() => loadEnv({ ...env, DEV_LOGIN: '' })).toThrow('GOOGLE_CLIENT_ID');
});
