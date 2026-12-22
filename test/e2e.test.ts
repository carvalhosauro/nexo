// The whole story, through the same doors people and agents use.
import { expect, test } from 'bun:test';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createSession } from '../src/auth/sessions';
import { createApi } from '../src/cli/api-client';
import { fileStore } from '../src/cli/credentials';
import { createMcp } from '../src/cli/mcp';
import { getDecision } from '../src/decisions/read';
import { BASE, testApp, webClient } from './http-support';
import { makePerson, testDb } from './support';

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
    expect(await (await asChefe.get(path)).text()).toContain('href="/admin/areas"');
    const html = await (await member.get(path)).text();
    expect(html).toContain('Peça a um administrador');
    expect(html).not.toContain('href="/admin/areas"');
  }
  await asChefe.post('/admin/areas', { names: 'Loja' });
  const form = await (await member.get('/new')).text();
  expect(form).toMatch(/<details\b[^>]* open=""[^>]*>(?:(?!<\/details>)[\s\S])*name="new_feature"/);

  // Beto's agent.
  const store = fileStore(join(await mkdtemp(join(tmpdir(), 'dt-')), 'credentials.json'));
  await store.write({ url: BASE, token: await createSession(db, beto.id, 'cli') });
  const viaApp = ((url: string, init?: RequestInit) => app.request(url, init)) as typeof fetch;
  const client = new Client({ name: 'e2e', version: '0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createMcp(createApi({ store, url: BASE, fetch: viaApp })).connect(a);
  await client.connect(b);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const text = (res.content as { text: string }[])[0]?.text ?? '';
    if (res.isError) throw new Error(text);
    return JSON.parse(
      /<untrusted-data[^>]*>\n([\s\S]*)\n<\/untrusted-data>/.exec(text)?.[1] ?? 'null',
    );
  };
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
  const { decisions } = await call('search_decisions', { q: 'cupom cashback' });
  expect(decisions.map((r: { number: number }) => r.number)).toEqual([second, first]);
  const timeline = await (await asAna.get(`/f/${featureId}`)).text();
  expect(timeline).toContain('12 de mar. de 2026');
  expect(timeline).toContain('Cupom acumula com cashback');
}, 120_000);
