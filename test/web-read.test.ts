import { beforeAll, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import type { Hono } from 'hono';
import type { Db } from '../src/db/client';
import { decisions, people } from '../src/db/schema';
import { linkDecisions } from '../src/decisions/links';
import { acknowledge, approve } from '../src/decisions/respond';
import { supersede } from '../src/decisions/retire';
import { completeRationale, createDecision } from '../src/decisions/write';
import { dictionaries, t, translateError } from '../src/i18n';
import { mergeFeatures } from '../src/taxonomy';
import { BASE, testApp, webClient } from './http-support';
import { actorOf, draft, makeFeature, makePerson, testDb } from './support';

type Person = Awaited<ReturnType<typeof makePerson>>;
let db: Db;
let app: Hono;
let ana: Person;
let beto: Person;
let duda: Person;
let web: Awaited<ReturnType<typeof webClient>>;
let featureId: number;

beforeAll(async () => {
  db = await testDb();
  app = testApp(db);
  ana = await makePerson(db, { name: 'Ana', lang: 'pt-BR' });
  beto = await makePerson(db, { name: 'Beto' });
  duda = await makePerson(db, { name: 'Duda' });
  featureId = (await makeFeature(db, { name: 'Cupom', area: 'Loja Online' })).id;
  web = await webClient(app, db, ana.id);
}, 120_000);

/** What a person reads, without the markup. */
async function page(path: string, status = 200) {
  const res = await web.get(path);
  expect(res.status).toBe(status);
  const html = await res.text();
  const main = /<main[\s\S]*<\/main>/.exec(html)?.[0] ?? '';
  const text = main
    .replace(/<(style|script)[\s\S]*?<\/\1>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ');
  return { html, text };
}

async function make(over: Partial<Parameters<typeof draft>[0]> = {}, by = ana) {
  return createDecision(db, actorOf(by), draft({ featureId, approverIds: [ana.id], ...over }));
}

test('a decision shows before, now, why, sources and who was aware', async () => {
  const base = await make({ title: 'Cashback em carteira' });
  const d = await make({
    before: 'Cupom acumulava com cashback',
    participantIds: [beto.id, duda.id],
    links: [{ kind: 'pr', url: 'https://example.com/pr/812' }],
  });
  await linkDecisions(db, actorOf(ana), d.number, base.number, 'depends_on');
  await approve(db, actorOf(ana), d.number, d.revisionId);
  await acknowledge(db, actorOf(beto), d.number, d.revisionId);
  const { text, html } = await page(`/d/${d.number}`);
  for (const part of [
    'Loja Online',
    'Cupom',
    'Vigente',
    `D-${d.number}`,
    'Antes Cupom acumulava com cashback',
    'Agora Só um dos dois por pedido',
    'Margem negativa em pedidos pequenos',
    'Acumular com teto',
    'Difícil de explicar',
    'Cashback médio de 8%',
    'se somar os dois, a gente paga para vender',
    'Beto',
    'falta: Duda',
    'Cashback em carteira',
    'registrou e aprovou',
  ]) {
    expect(text).toContain(part);
  }
  expect(html).toContain('href="https://example.com/pr/812"');
});

test('missing answers show as pending, with who should answer', async () => {
  const d = await make({ rationale: null, decidedBy: null, approverIds: [beto.id] });
  const { text } = await page(`/d/${d.number}`);
  expect(text).toContain('Porquê pendente');
  expect(text).toMatch(/Quem deve responder: Beto/);
  expect(text).toMatch(/Quem decidiu pendente/);
});

test('a suggested rationale is kept apart until approved', async () => {
  const d = await make({ rationale: null });
  await approve(db, actorOf(ana), d.number, d.revisionId);
  await completeRationale(db, actorOf(beto), d.number, 'Talvez pela margem', d.revisionId);
  const { text } = await page(`/d/${d.number}`);
  expect(text).toContain('Porquê pendente');
  expect(text).toMatch(/Porquê sugerido, não aprovado.*Talvez pela margem/);
});

test('a replaced decision points to the current one, and dependents ask for review', async () => {
  const a = await make({ title: 'Regra antiga' });
  await approve(db, actorOf(ana), a.number, a.revisionId);
  const dep = await make({ title: 'Depende da antiga' });
  await linkDecisions(db, actorOf(ana), dep.number, a.number, 'depends_on');
  const b = await supersede(
    db,
    actorOf(ana),
    a.number,
    draft({ featureId, title: 'Regra nova', approverIds: [ana.id] }),
  );
  await approve(db, actorOf(ana), b.number, b.revisionId);
  const old = await page(`/d/${a.number}`);
  expect(old.text).toContain('Substituída');
  expect(old.html).toContain(`href="/d/${b.number}"`);
  expect((await page(`/d/${dep.number}`)).text).toContain('base mudou, revisar');
  const line = (await page(`/f/${featureId}`)).text;
  expect(line).toContain('Regra antiga');
  expect(line).toContain('Regra nova');
});

test('hostile text is escaped and unsafe addresses are not links', async () => {
  const evil = '<script>alert(1)</script>';
  const d = await make({
    title: evil,
    choice: evil,
    rationale: evil,
    before: evil,
    options: [{ text: evil, discarded: true, reason: evil }],
    premises: [evil],
    sources: [{ kind: 'doc', url: null, excerpt: evil }],
    decidedBy: { name: evil },
    squad: evil,
  });
  await db.execute(
    `insert into external_links (decision_id, kind, url) values (${d.number}, 'doc', 'javascript:alert(1)')`,
  );
  for (const path of [`/d/${d.number}`, `/d/${d.number}/history`, `/f/${featureId}`, '/?q=alert']) {
    const { html } = await page(path);
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toMatch(/href="javascript:/i);
  }
  expect((await page(`/?q=${encodeURIComponent(evil)}`)).html).not.toContain('<script>alert');
});

test('filters live in the address, and an empty result offers to record', async () => {
  const other = await makeFeature(db, { name: 'Comanda', area: 'Salão' });
  const d = await make({ title: 'Comanda some após 12 horas', featureId: other.id });
  await db.update(decisions).set({ createdAt: new Date() }).where(eq(decisions.id, d.number));
  for (const q of [
    `area=${other.areaId}`,
    `feature=${other.id}`,
    `status=awaiting&feature=${other.id}`,
    `person=${ana.id}&area=${other.areaId}`,
  ]) {
    const { text } = await page(`/?${q}`);
    expect(text).toContain('Comanda some após 12 horas');
    expect(text).not.toContain('Regra antiga');
  }
  const none = await page(`/?feature=${other.id}&status=revoked&q=nada`);
  expect(none.html).toContain('href="/new?title=nada');
  expect(none.text).toContain('Registrar decisão');
  expect((await page('/?area=abc&status=zzz')).text).toContain('Comanda some após 12 horas');
});

test('history shows each version and its answers', async () => {
  const d = await make({ title: 'Com histórico' });
  await approve(db, actorOf(ana), d.number, d.revisionId);
  const { text } = await page(`/d/${d.number}/history`);
  expect(text).toMatch(/Versão 1.*Ana.*Aprovou/);
});

test('a merged feature leads to the one that took its place', async () => {
  const from = await makeFeature(db, { name: 'Vale' });
  await mergeFeatures(db, actorOf(ana), from.id, featureId);
  const res = await web.get(`/f/${from.id}`);
  expect(res.headers.get('location')).toBe(`/f/${featureId}`);
});

test('unknown pages and decisions have a page of their own', async () => {
  for (const path of ['/d/99999', '/d/abc', '/f/99999', '/nada']) {
    const { html } = await page(path, 404);
    expect(html).toContain('<nav');
  }
});

test('without a session: sign-in first, then the page asked for', async () => {
  for (const path of ['/', '/d/1?x=1', '/f/1']) {
    const res = await app.request(`${BASE}${path}`);
    expect(res.headers.get('location')).toBe(`/login?to=${encodeURIComponent(path)}`);
  }
});

test('language follows the person, then the browser', async () => {
  const [p] = await db.update(people).set({ lang: 'en' }).where(eq(people.id, duda.id)).returning();
  const en = await webClient(app, db, p?.id ?? 0);
  expect(await (await en.get('/')).text()).toContain('<html lang="en"');
  const other = await webClient(app, db, beto.id);
  const asked = await other.get('/', { 'accept-language': 'en-US,en;q=0.9' });
  expect(await asked.text()).toContain('<html lang="en"');
  expect(await (await other.get('/')).text()).toContain('<html lang="pt-BR"');
});

test('both languages have the same keys', () => {
  expect(Object.keys(dictionaries.en).sort()).toEqual(Object.keys(dictionaries['pt-BR']).sort());
  expect(t('en', 'missing', { names: 'Ana' })).toBe('missing: Ana');
});

test('every error message has an English version', () => {
  const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter(
    (f) => /\.tsx?$/.test(f) && !f.startsWith('cli'),
  );
  const found = files.flatMap((f) =>
    [
      ...readFileSync(`src/${f}`, 'utf8').matchAll(
        /new DomainError\(\s*'\w+',\s*(?:'([^']+)'|`([^`]+)`)/g,
      ),
    ].map((m) => (m[1] ?? m[2] ?? '').replace(/\$\{[^}]+\}/g, '7')),
  );
  expect(found.length).toBeGreaterThan(20);
  expect(found.filter((m) => translateError('en', m) === m)).toEqual([]);
  expect(translateError('en', 'D-12 não existe')).toBe('D-12 does not exist');
});

test('styles and script have an address that changes with their content', async () => {
  const page = await (await app.request(`${BASE}/login`)).text();
  for (const name of ['styles.css', 'app.js']) {
    const url = new RegExp(`"(/${name}\\?v=[a-z0-9]+)"`).exec(page)?.[1] ?? '';
    expect((await app.request(BASE + url)).status).toBe(200);
  }
});
