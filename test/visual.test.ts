import { beforeAll, expect, test } from 'bun:test';
import type { Db } from '../src/db/client';
import { getDecision } from '../src/decisions/read';
import { acknowledge, approve } from '../src/decisions/respond';
import { activityByMonth, cardDetails, statusCounts } from '../src/decisions/stats';
import { createDecision } from '../src/decisions/write';
import { testApp, webClient } from './http-support';
import { actorOf, draft, makeFeature, makePerson, testDb } from './support';

type Person = Awaited<ReturnType<typeof makePerson>>;
let db: Db;
let ana: Person;
let beto: Person;
let web: Awaited<ReturnType<typeof webClient>>;
const TZ = 'America/Sao_Paulo';

beforeAll(async () => {
  db = await testDb();
  ana = await makePerson(db, { name: 'Ana Souza', lang: 'pt-BR' });
  beto = await makePerson(db, { name: 'Beto Lima', lang: 'pt-BR' });
  web = await webClient(testApp(db), db, ana.id);
}, 120_000);

const html = async (path: string) => {
  const res = await web.get(path);
  expect(res.status).toBe(200);
  return res.text();
};

async function record(over: Partial<Parameters<typeof draft>[0]> = {}) {
  const featureId = over.featureId ?? (await makeFeature(db)).id;
  return createDecision(db, actorOf(ana), draft({ approverIds: [ana.id], ...over, featureId }));
}

test('activity counts decisions by the month they were made, with empty months kept', async () => {
  const f = await makeFeature(db);
  const on = (date: string) => ({ decidedOn: { date, precision: 'day' as const } });
  for (const date of ['2025-12-01', '2025-12-31', '2025-10-15', '2024-12-31']) {
    await record({ featureId: f.id, ...on(date) });
  }
  const activity = await activityByMonth(db, new Date('2025-12-23T12:00:00Z'), TZ);
  const months = activity.of((x) => x.featureId === f.id);
  expect(months).toHaveLength(12);
  expect(months[0]).toEqual({ month: '2025-01', count: 0 });
  expect(months.slice(-3)).toEqual([
    { month: '2025-10', count: 1 },
    { month: '2025-11', count: 0 },
    { month: '2025-12', count: 2 },
  ]);
});

test('every state is counted, with zero where there is none', async () => {
  const before = await statusCounts(db);
  const d = await record();
  await approve(db, actorOf(ana), d.number, d.revisionId);
  await record({ choice: null, rationale: null });
  const after = await statusCounts(db);
  expect(after.in_force - before.in_force).toBe(1);
  expect(after.open - before.open).toBe(1);
  expect(after.revoked).toBe(0);
});

test('a line in a list knows its date and its people', async () => {
  const d = await record({ approverIds: [ana.id], participantIds: [beto.id, ana.id] });
  const card = (await cardDetails(db, [d.number], TZ)).get(d.number);
  expect(card?.date).toBe('2026-03-12');
  expect(card?.people.map((p) => p.name)).toEqual(['Ana Souza', 'Beto Lima']);
  expect(await cardDetails(db, [], TZ)).toEqual(new Map());
});

test('home opens with the states and the rhythm, and a search leaves them out', async () => {
  const page = await html('/');
  expect(page).toContain('class="overview"');
  expect(page).toMatch(/<a[^>]*href="\/\?status=awaiting"[^>]*>[\s\S]*?Aguardando aprovação/);
  expect(page).toMatch(/<svg[^>]*role="img"[^>]*aria-label="Decisões nos últimos 12 meses/);
  expect(await html('/?q=cupom')).not.toContain('class="overview"');
});

test('the decision page shows each person with what they did', async () => {
  const d = await record({ approverIds: [ana.id, beto.id], participantIds: [beto.id] });
  await approve(db, actorOf(ana), d.number, d.revisionId);
  const page = await html(`/d/${d.number}`);
  const person = (name: string) =>
    new RegExp(`<li class="face[^"]*">(?:(?!</li>)[\\s\\S])*${name}[\\s\\S]*?</li>`).exec(
      page,
    )?.[0];
  expect(person('Ana Souza')).toContain('aprovou');
  expect(person('Beto Lima')).toContain('falta aprovar');
  expect(page).toContain('1 de 2 aprovaram');
});

test('people are tagged from the decision, and told once it applies', async () => {
  const d = await record();
  await approve(db, actorOf(ana), d.number, d.revisionId);
  const page = await html(`/d/${d.number}`);
  expect(page).toContain(`action="/d/${d.number}/people"`);
  const sent = await web.post(`/d/${d.number}/people`, { participant: [String(beto.id)] });
  expect(sent.headers.get('location')).toBe(`/d/${d.number}?done=done.tagged`);
  expect((await getDecision(db, d.number)).participants.map((p) => p.person.id)).toEqual([beto.id]);
  const asBeto = await webClient(testApp(db), db, beto.id);
  expect(await (await asBeto.get('/queue')).text()).toContain(`href="/d/${d.number}"`);
  await acknowledge(db, actorOf(beto), d.number, d.revisionId);
  expect(await html(`/d/${d.number}`)).toContain('está ciente');
  const reader = await makePerson(db, { role: 'reader' });
  const asReader = await webClient(testApp(db), db, reader.id);
  expect((await asReader.post(`/d/${d.number}/people`)).status).toBe(403);
});

test('features and the timeline draw what happened by month', async () => {
  const f = await makeFeature(db, { name: 'Troco', area: 'Caixa' });
  await record({ featureId: f.id });
  const list = await html('/features');
  expect(list).toContain('class="spark"');
  expect(list).toContain('class="coverage-bar"');
  expect(await html(`/f/${f.id}`)).toContain('Decisões nos últimos 12 meses');
  expect(await html(`/timeline?feature=${f.id}`)).toContain('Decisões nos últimos 12 meses');
});

test('the queue says how long each one waits', async () => {
  await record({ title: 'Prazo do repasse' });
  const page = await html('/queue');
  expect(page).toContain('Prazo do repasse');
  expect(page).toContain('esperando desde hoje');
  expect(page).toContain('Ler e responder');
});

test('the actions of a decision are in the bar that stays at the top', async () => {
  const d = await record({ title: 'Barra fixa' });
  await approve(db, actorOf(ana), d.number, d.revisionId);
  const page = await html(`/d/${d.number}`);
  const bar = /<div class="bar">[\s\S]*?<main/.exec(page)?.[0] ?? '';
  expect(bar).toContain('Barra fixa');
  expect(bar).toContain('Vigente');
  expect(bar).toContain(`href="/d/${d.number}/supersede"`);
  // Every option opens a dialog that exists on the page.
  const targets = [...bar.matchAll(/popovertarget="([^"]+)"/g)].map((m) => m[1]);
  expect(targets).toEqual(
    ['approvers', 'organize', 'link', 'revoke'].filter((x) => targets.includes(x)),
  );
  expect(targets).toContain('revoke');
  for (const id of targets) expect(page).toContain(`id="${id}" class="pop"`);
});
