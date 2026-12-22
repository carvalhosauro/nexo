import { beforeAll, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import type { Hono } from 'hono';
import { decisionCard } from '../src/chat/cards';
import { chatClient } from '../src/chat/client';
import type { Db } from '../src/db/client';
import { chatLinks, people } from '../src/db/schema';
import { getDecision } from '../src/decisions/read';
import { createDecision, reviseDecision } from '../src/decisions/write';
import { BASE, testApp, testEnv, webClient } from './http-support';
import { actorOf, draft, makeFeature, makePerson, testDb } from './support';

type Person = Awaited<ReturnType<typeof makePerson>>;
let db: Db;
let app: Hono;
let ana: Person;
let beto: Person;
let featureId: number;
let key: CryptoKeyPair;

const ENDPOINT = `${BASE}/webhooks/google-chat`;
const env = testEnv({ GOOGLE_CHAT_SERVICE_ACCOUNT: 'e30=', GOOGLE_CHAT_PROJECT_NUMBER: '42' });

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
  const jwk = await crypto.subtle.exportKey('jwk', key.publicKey);
  const keys = (async () => Response.json({ keys: [{ ...jwk, kid: 'k' }] })) as unknown;
  app = testApp(db, { env, fetch: keys as typeof fetch });
  ana = await makePerson(db, {
    name: 'Ana',
    email: 'ana@example.com',
    chatUser: 'users/1',
    chatSpace: 'spaces/1',
  });
  beto = await makePerson(db, { name: 'Beto', chatUser: 'users/2', chatSpace: 'spaces/2' });
  featureId = (await makeFeature(db)).id;
}, 120_000);

async function jwt(claims: object) {
  const part = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + 300;
  const input = `${part({ alg: 'RS256', kid: 'k' })}.${part({ exp, ...claims })}`;
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key.privateKey,
    new TextEncoder().encode(input),
  );
  return `${input}.${Buffer.from(sig).toString('base64url')}`;
}
const CHAT = { iss: 'chat@system.gserviceaccount.com', aud: '42' };
const ADD_ON = {
  iss: 'https://accounts.google.com',
  aud: ENDPOINT,
  email: 'service-42@gcp-sa-gsuiteaddons.iam.gserviceaccount.com',
  email_verified: true,
};

async function post(body: object, claims: object | null = CHAT) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (claims) headers.authorization = `Bearer ${await jwt(claims)}`;
  const res = await app.request(ENDPOINT, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, text, json: text ? JSON.parse(text) : null };
}
const dm = (n: string) => ({ name: `spaces/${n}`, spaceType: 'DIRECT_MESSAGE' });
const message = (user: object, space: object) => ({ type: 'MESSAGE', user, space });
const click = (user: string, p: { n: number; revision: number; person: number }) => ({
  type: 'CARD_CLICKED',
  user: { name: user },
  space: dm('1'),
  common: {
    parameters: {
      action: 'approve',
      decision: String(p.n),
      revision: String(p.revision),
      person: String(p.person),
    },
  },
});
const make = () =>
  createDecision(db, actorOf(beto), draft({ featureId, approverIds: [ana.id, beto.id] }));

test('unsigned, badly signed or foreign events are refused', async () => {
  const event = message({ name: 'users/9' }, dm('9'));
  for (const claims of [
    null,
    { ...CHAT, aud: '43' },
    { ...CHAT, iss: 'someone@example.com' },
    { ...CHAT, exp: 1 },
    { ...ADD_ON, email: 'service-43@gcp-sa-gsuiteaddons.iam.gserviceaccount.com' },
    { ...ADD_ON, aud: 'https://other.example/webhooks/google-chat' },
  ]) {
    expect((await post(event, claims)).status).toBe(401);
  }
  expect((await post(event)).status).toBe(200);
  const off = testApp(db);
  expect((await off.request(ENDPOINT, { method: 'POST' })).status).toBe(404);
});

test('a stranger gets a link that works once, only for the same e-mail', async () => {
  const caio = await makePerson(db, { name: 'Caio', email: 'caio@example.com' });
  const user = { name: 'users/3', email: 'Caio@example.com' };
  const { json } = await post(message(user, dm('3')));
  const path = /\/chat\/link\?token=[\w-]+/.exec(json.text)?.[0] ?? '';
  const token = path.split('=')[1] ?? '';
  const anonymous = await app.request(`${BASE}${path}`);
  expect(anonymous.headers.get('location')).toContain('/login');
  const other = await webClient(app, db, ana.id);
  expect((await other.post('/chat/link', { token })).status).toBe(403);
  const web = await webClient(app, db, caio.id);
  expect(await (await web.get(path)).text()).toContain('Caio@example.com');
  expect((await web.post('/chat/link', { token })).status).toBe(302);
  const [row] = await db.select().from(people).where(eq(people.id, caio.id));
  expect(row).toMatchObject({ chatUser: 'users/3', chatSpace: 'spaces/3' });
  expect((await web.post('/chat/link', { token })).status).toBe(422);
  expect((await post(message(user, dm('3')))).json.text).toContain(`${BASE}/queue`);
});

test('the link expires, and is never given in a group', async () => {
  const user = { name: 'users/4', email: 'x@example.com' };
  const group = await post(message(user, { name: 'spaces/g', spaceType: 'SPACE' }));
  expect(group.text).not.toContain('/chat/link');
  const { json } = await post(message(user, dm('4')));
  const token = /token=([\w-]+)/.exec(json.text)?.[1] ?? '';
  await db.update(chatLinks).set({ expiresAt: new Date(0) });
  const p = await makePerson(db, { email: 'x@example.com' });
  expect((await (await webClient(app, db, p.id)).post('/chat/link', { token })).status).toBe(422);
});

test('approving from the card counts, and the card says so', async () => {
  const d = await make();
  const at = { n: d.number, revision: d.revisionId };
  const { json } = await post(click('users/1', { ...at, person: ana.id }));
  expect(json.actionResponse.type).toBe('UPDATE_MESSAGE');
  expect(JSON.stringify(json.cardsV2)).toContain('Aprovada por Ana');
  expect(JSON.stringify(json.cardsV2)).not.toContain('"approve"');
  const view = await getDecision(db, d.number);
  expect(view.current.responses).toMatchObject([{ kind: 'approve', via: 'chat' }]);
});

test('the add-on format gets its own kind of answer', async () => {
  const d = await make();
  const { user, space, common } = click('users/1', {
    n: d.number,
    revision: d.revisionId,
    person: ana.id,
  });
  const event = { commonEventObject: common, chat: { user, buttonClickedPayload: { space } } };
  const { json } = await post(event, ADD_ON);
  const updated = json.hostAppDataAction.chatDataAction.updateMessageAction.message;
  expect(JSON.stringify(updated)).toContain('Aprovada por Ana');
});

test('an old card does not count', async () => {
  const d = await make();
  const input = draft({ featureId, choice: 'Outra', approverIds: [ana.id, beto.id] });
  await reviseDecision(db, actorOf(beto), d.number, input, d.revisionId);
  const old = { n: d.number, revision: d.revisionId, person: ana.id };
  const { text } = await post(click('users/1', old));
  expect(text).toContain('O texto mudou');
  expect(text).toContain(`${BASE}/d/${d.number}`);
  expect((await getDecision(db, d.number)).history.flatMap((r) => r.responses)).toEqual([]);
});

test('a button pressed by someone else is refused', async () => {
  const d = await make();
  const card = { n: d.number, revision: d.revisionId, person: ana.id };
  for (const user of ['users/2', 'users/99']) {
    expect((await post(click(user, card))).status).toBe(200);
  }
  expect((await getDecision(db, d.number)).current.responses).toEqual([]);
});

test('strange events never break the endpoint', async () => {
  for (const body of [
    {},
    { type: 'X' },
    { type: 'CARD_CLICKED' },
    { chat: {} },
    [],
    { type: 'CARD_CLICKED', user: { name: 'users/1' }, space: dm('1'), common: {} },
  ]) {
    expect((await post(body)).status).toBeLessThan(500);
  }
});

test('the card escapes, truncates and links to the web', async () => {
  const input = draft({
    featureId,
    approverIds: [ana.id],
    choice: `<b>x</b>${'&'.repeat(9000)}`,
    rationale: 'y'.repeat(9000),
  });
  const { number } = await createDecision(db, actorOf(beto), input);
  const d = await getDecision(db, number);
  const card = decisionCard({ kind: 'approve', d, person: ana, env });
  const json = JSON.stringify(card);
  expect(json).toContain('&lt;b&gt;x');
  expect(json).not.toContain('<b>x');
  const texts = [...json.matchAll(/"text":"([^"]*)"/g)].map((m) => m[1]?.length ?? 0);
  expect(texts.reduce((a, b) => a + b, 0)).toBeLessThan(4200);
  expect(json).not.toMatch(/&(a|am|amp|l|lt|g|gt)?…/);
  expect(json).toContain(`${BASE}/d/${number}`);
  expect(json).toContain('Contestar');
  expect(json.match(/"action":\{/g)).toHaveLength(1);
});

test('the client signs in as the service account and sends once per request', async () => {
  const pair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const der = Buffer.from(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const pem = `-----BEGIN PRIVATE KEY-----\n${der.toString('base64')}\n-----END PRIVATE KEY-----\n`;
  const account = JSON.stringify({ client_email: 'bot@example.com', private_key: pem });
  const calls: { url: string; auth: string | null }[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    calls.push({ url, auth: new Headers(init.headers).get('authorization') });
    if (url.includes('oauth2')) return Response.json({ access_token: 'tok', expires_in: 3600 });
    return url.includes('spaces/bad')
      ? new Response('{"error":{"message":"gone"}}', { status: 404 })
      : Response.json({});
  }) as unknown as typeof fetch;
  for (const value of [account, Buffer.from(account).toString('base64')]) {
    calls.length = 0;
    const client = chatClient(value, fake);
    await client.send('spaces/1', { text: 'oi' }, 'req-1');
    await client.send('spaces/1', { text: 'oi' }, 'req-2');
    expect(calls).toHaveLength(3);
    expect(calls[1]).toEqual({
      url: 'https://chat.googleapis.com/v1/spaces/1/messages?requestId=req-1',
      auth: 'Bearer tok',
    });
    await expect(client.send('spaces/bad', {}, 'r')).rejects.toThrow('404');
  }
});
