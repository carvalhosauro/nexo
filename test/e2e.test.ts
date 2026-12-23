// The whole story, through the same doors people and agents use.
import { expect, test } from 'bun:test';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { eq } from 'drizzle-orm';
import type { Hono } from 'hono';
import { createSession } from '../src/auth/sessions';
import { createApi } from '../src/cli/api-client';
import { fileStore } from '../src/cli/credentials';
import { createMcp } from '../src/cli/mcp';
import { dayOf, monthsBefore } from '../src/dates';
import type { Db } from '../src/db/client';
import { decisions } from '../src/db/schema';
import { getDecision } from '../src/decisions/read';
import { BASE, testApp, webClient } from './http-support';
import { makeFeature, makePerson, testDb } from './support';

/** The plugin a person's agent uses, talking to the app. */
async function agentOf(app: Hono, db: Db, personId: number) {
  const store = fileStore(join(await mkdtemp(join(tmpdir(), 'dt-')), 'credentials.json'));
  await store.write({ url: BASE, token: await createSession(db, personId, 'cli') });
  const viaApp = ((url: string, init?: RequestInit) => app.request(url, init)) as typeof fetch;
  const client = new Client({ name: 'e2e', version: '0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createMcp(createApi({ store, url: BASE, fetch: viaApp })).connect(a);
  await client.connect(b);
  return async (name: string, args: Record<string, unknown> = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const text = (res.content as { text: string }[])[0]?.text ?? '';
    if (res.isError) throw new Error(text);
    return JSON.parse(
      /<untrusted-data[^>]*>\n([\s\S]*)\n<\/untrusted-data>/.exec(text)?.[1] ?? 'null',
    );
  };
}

test('from old minutes to a replaced decision, with its past intact', async () => {
  const db = await testDb();
  const app = testApp(db);
  const chefe = await makePerson(db, { name: 'Chefe', role: 'admin' });
  const ana = await makePerson(db, { name: 'Ana' });
  const beto = await makePerson(db, { name: 'Beto' });

  // An empty server: the administrator creates the first area.
  const asChefe = await webClient(app, db, chefe.id);
  const member = await webClient(app, db, ana.id);
  for (const path of ['/', '/new']) {
    expect(await (await asChefe.get(path)).text()).toContain('href="/features#new-area"');
    const html = await (await member.get(path)).text();
    expect(html).toContain('Peça a um administrador');
    expect(html).not.toContain('href="/features#new-area"');
  }
  await asChefe.post('/areas', { names: 'Loja' });
  const form = await (await member.get('/new')).text();
  expect(form).toMatch(/<details\b[^>]* open=""[^>]*>(?:(?!<\/details>)[\s\S])*name="new_feature"/);

  const call = await agentOf(app, db, beto.id);
  const context = await call('list_context');
  const made = await call('create_feature', {
    areaId: context.areas[0].id,
    name: 'Cupom',
    confirmed_by_user: true,
  });
  const featureId = made.created.id;
  const minutes = {
    featureId,
    title: 'Cupom acumula com cashback',
    choice: 'Pode usar os dois',
    rationale: 'Aumentar a recompra',
    decidedOn: { date: '2026-03-12', precision: 'day' },
    sources: [{ kind: 'meeting', url: null, excerpt: 'libera os dois por enquanto' }],
    approverIds: [ana.id],
    confirmed_by_user: true,
  };
  const first = (await call('save_decision', minutes)).number;

  const asAna = await webClient(app, db, ana.id);
  const answer = async (n: number) =>
    asAna.post(`/d/${n}/approve`, { revision: String((await getDecision(db, n)).current.id) });
  expect((await answer(first)).status).toBe(302);

  // Months later the rule changes, with Beto as the approver.
  const second = (
    await call('supersede_decision', {
      ...minutes,
      replaces: first,
      title: 'Cupom não acumula',
      choice: 'Só um dos dois',
      rationale: 'Margem negativa',
      decidedOn: { date: '2026-09-01', precision: 'day' },
      approverIds: [beto.id],
    })
  ).number;
  const asBeto = await webClient(app, db, beto.id);
  const seen = (await getDecision(db, second)).current.id;
  await asBeto.post(`/d/${second}/approve`, { revision: String(seen) });
  // Ana approved the old one, so it still holds until she lets go.
  expect((await getDecision(db, first)).status).toBe('in_force');
  const id = (await getDecision(db, second)).replaces?.retirementId;
  const release = { verdict: 'approve', revision: String(seen), back: String(second) };
  expect((await asAna.post(`/retirements/${id}`, release)).status).toBe(302);

  expect((await getDecision(db, first)).status).toBe('superseded');
  const found = await call('search_decisions', { q: 'cupom cashback' });
  expect(found.decisions.map((r: { number: number }) => r.number)).toEqual([second, first]);
  const timeline = await (await asAna.get(`/f/${featureId}`)).text();
  expect(timeline).toContain('12 de mar. de 2026');
  expect(timeline).toContain('Cupom acumula com cashback');
}, 120_000);

test('from an imported card to the map', async () => {
  const db = await testDb();
  const app = testApp(db);
  const ana = await makePerson(db, { name: 'Ana' });
  const robo = await makePerson(db, { name: 'Zuleica' });
  const cupom = await makeFeature(db, { name: 'Cupom' });
  await makeFeature(db, { name: 'Vitrine' });
  const web = await webClient(app, db, ana.id);
  const main = async (path: string) => {
    const html = await (await web.get(path)).text();
    return html.slice(html.indexOf('<main'), html.indexOf('</main>'));
  };
  const missing = async () =>
    (await main('/features/map')).split('<section class="canvas"')[0] ?? '';

  const day = monthsBefore(dayOf(new Date(), 'America/Sao_Paulo'), 8);
  const card = {
    featureId: cupom.id,
    title: 'Cupom não acumula com cashback',
    choice: 'Só um dos dois',
    rationale: 'Margem negativa',
    decidedOn: { date: day, precision: 'day' },
    sources: [{ kind: 'card', url: 'https://linear.app/loja/issue/LOJ-7/cupom', excerpt: 'só um' }],
    approverIds: [ana.id],
    confirmed_by_user: true,
  };
  const recorder = await agentOf(app, db, ana.id);
  const { number } = await recorder('save_decision', card);
  const revision = String((await getDecision(db, number)).current.id);
  expect((await web.post(`/d/${number}/approve`, { revision })).status).toBe(302);

  // It sits in the month it was decided, not in the month it was imported.
  const timeline = await main('/timeline');
  const months = [...timeline.matchAll(/<h2[^>]*>([^<]+)</g)].map((m) => m[1]);
  const month = new Date(`${day}T12:00:00Z`).toLocaleDateString('pt-BR', { month: 'long' });
  expect(months.join(' ').toLowerCase()).toContain(month);
  expect(timeline).toContain(card.title);

  // Nothing new for eight months. Then an agent reads it, so it is in use after all.
  expect(await main('/features/map')).toContain('Cupom: Registrada, Parada');
  expect(await missing()).not.toContain('Cupom');
  const imported = { createdAt: new Date(Date.now() - 2 * 86_400_000) };
  await db.update(decisions).set(imported).where(eq(decisions.id, number));
  await (await agentOf(app, db, robo.id))('find_related', {
    text: 'cupom',
    featureId: cupom.id,
  });
  const list = await missing();
  expect(list.indexOf(`/new?feature=${cupom.id}`)).toBeGreaterThan(0);
  expect(list.indexOf(`/new?feature=${cupom.id}`)).toBeLessThan(list.indexOf('Vitrine'));

  await expect(recorder('save_decision', card)).rejects.toThrow(`já está na D-${number}`);

  // Who looked it up is kept nowhere a reader can see. Forms may offer anyone as a participant.
  for (const path of [
    '/features',
    '/features/map',
    '/timeline',
    `/f/${cupom.id}`,
    `/d/${number}`,
  ]) {
    const read = (await main(path)).replace(/<fieldset[\s\S]*?<\/fieldset>/g, '');
    expect(read).not.toContain('Zuleica');
  }
}, 120_000);
