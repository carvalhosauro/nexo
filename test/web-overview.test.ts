import { beforeAll, expect, test } from 'bun:test';
import type { Hono } from 'hono';
import type { Db } from '../src/db/client';
import { approve } from '../src/decisions/respond';
import { createDecision } from '../src/decisions/write';
import { makeView } from '../src/web/layout';
import { ago } from '../src/web/parts';
import { testApp, webClient } from './http-support';
import { actorOf, draft, makeFeature, makePerson, testDb } from './support';

type Client = Awaited<ReturnType<typeof webClient>>;
let db: Db;
let app: Hono;
let ana: Awaited<ReturnType<typeof makePerson>>;
let member: Client;
let admin: Client;

beforeAll(async () => {
  db = await testDb();
  app = testApp(db);
  ana = await makePerson(db, { name: 'Ana', lang: 'pt-BR' });
  member = await webClient(app, db, ana.id);
  const chefe = await makePerson(db, { name: 'Chefe', role: 'admin', lang: 'pt-BR' });
  admin = await webClient(app, db, chefe.id);
}, 120_000);

async function html(client: Client, path: string) {
  const res = await client.get(path);
  expect(res.status).toBe(200);
  return res.text();
}

const main = (page: string) => /<main[\s\S]*<\/main>/.exec(page)?.[0] ?? '';

async function inForce(featureId: number, over: Partial<Parameters<typeof draft>[0]> = {}) {
  const input = draft({ approverIds: [ana.id], ...over, featureId });
  const d = await createDecision(db, actorOf(ana), input);
  await approve(db, actorOf(ana), d.number, d.revisionId);
  return d;
}

test('without features, the page says how to start', async () => {
  const empty = await testDb();
  const site = testApp(empty);
  const boss = await makePerson(empty, { role: 'admin', lang: 'pt-BR' });
  const someone = await makePerson(empty, { lang: 'pt-BR' });
  const seen = main(await html(await webClient(site, empty, boss.id), '/features'));
  expect(seen).toContain('href="/admin/areas"');
  const told = main(await html(await webClient(site, empty, someone.id), '/features'));
  expect(told).toContain('Peça a um administrador');
  expect(told).not.toContain('/admin/');
});

test('the features page groups features by area with count, last decision and health', async () => {
  const cupom = await makeFeature(db, { name: 'Cupom', area: 'Loja' });
  const vazia = await makeFeature(db, { name: 'Vitrine', area: 'Loja' });
  const frete = await makeFeature(db, { name: 'Frete', area: 'Entrega' });
  await inForce(cupom.id);
  await inForce(frete.id, { rationale: null });
  const page = main(await html(member, '/features'));
  const row = (id: number) =>
    new RegExp(`<li[^>]*>(?:(?!</li>)[\\s\\S])*href="/f/${id}"[\\s\\S]*?</li>`).exec(page)?.[0];
  expect(row(cupom.id)).toContain('Registrada');
  expect(row(cupom.id)).toContain('1 decisão');
  expect(row(cupom.id)).toContain('Última decisão há');
  expect(row(vazia.id)).toContain('Sem decisão');
  expect(row(vazia.id)).not.toContain('Última decisão');
  expect(row(frete.id)).toContain('Incompleta');
  // Areas come in order, each with its own features.
  expect(page.indexOf('Entrega')).toBeLessThan(page.indexOf('Loja'));
  expect(page.indexOf(`/f/${frete.id}"`)).toBeLessThan(page.indexOf(`/f/${cupom.id}"`));
});

test('the menu leads to features and marks it on a feature page', async () => {
  const f = await makeFeature(db);
  for (const path of ['/features', `/f/${f.id}`]) {
    const page = await html(member, path);
    expect(page).toMatch(/href="\/features" aria-current="page"/);
    expect(page).not.toMatch(/href="\/" aria-current/);
  }
  const d = await inForce(f.id);
  expect(await html(member, `/d/${d.number}`)).toMatch(/href="\/" aria-current="page"/);
});

test('only an administrator sees the link to manage features', async () => {
  await makeFeature(db);
  expect(main(await html(admin, '/features'))).toContain('href="/admin/features"');
  expect(main(await html(member, '/features'))).not.toContain('href="/admin/features"');
});

test('how long ago is told in the unit people would use', () => {
  const view = (lang: string) =>
    makeView(
      {
        req: {
          header: () => lang,
          query: () => undefined,
          path: '/',
          raw: new Request('http://x'),
        },
      } as never,
      { timezone: 'America/Sao_Paulo' },
    );
  const now = new Date('2026-12-22T01:00:00Z'); // still the 21st in São Paulo
  const pt = view('pt-BR');
  expect(ago(pt, '2026-12-21', now)).toBe('hoje');
  expect(ago(pt, '2026-12-20', now)).toBe('ontem');
  expect(ago(pt, '2026-12-11', now)).toBe('há 10 dias');
  expect(ago(pt, '2026-04-21', now)).toBe('há 8 meses');
  expect(ago(pt, '2024-05-01', now)).toBe('há 2 anos');
  expect(ago(view('en'), '2026-04-21', now)).toBe('8 months ago');
});
