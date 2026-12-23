import { beforeAll, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import type { Hono } from 'hono';
import { dayOf } from '../src/dates';
import type { Db } from '../src/db/client';
import { decisions, retirements } from '../src/db/schema';
import { linkDecisions } from '../src/decisions/links';
import { approve } from '../src/decisions/respond';
import { proposeRevocation } from '../src/decisions/retire';
import { createDecision } from '../src/decisions/write';
import { listContext, markConsulted } from '../src/taxonomy';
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
  expect(seen).toContain('action="/areas"');
  expect(seen).toContain('Uma parte grande do produto');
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

test('areas and features are organized from the list itself', async () => {
  await admin.post('/areas', { names: 'Balcão, Cozinha\nEstoque' });
  const areas = (await listContext(db)).areas.map((a) => a.name);
  expect(areas).toEqual(expect.arrayContaining(['Balcão', 'Cozinha', 'Estoque']));
  const vazia = main(await html(member, '/features'));
  expect(vazia).toContain('Balcão');
  expect(vazia).toContain('Nenhuma feature nesta área ainda.');
  expect(vazia).toContain('Nova feature em Balcão');
  expect(vazia).not.toContain('Nova área');
  expect(vazia).not.toContain('Editar área');
  const id = /id="area-(\d+)"(?:(?!id="area-)[\s\S])*Nova feature em Balcão/.exec(vazia)?.[1] ?? '';

  const made = await member.post('/features', { area: id, name: 'Senha de espera' });
  expect(made.headers.get('location')).toMatch(/^\/features\?done=done\.saved#feature-\d+$/);
  const featureId = /\d+$/.exec(made.headers.get('location') ?? '')?.[0];
  const near = await member.post('/features', { area: id, name: 'Senha da espera' });
  expect(near.status).toBe(422);
  expect(await near.text()).toContain('É outra coisa, criar mesmo assim');
  const same = await member.post('/features', { area: id, name: 'Senha de Espera' });
  expect(await same.text()).not.toContain('criar mesmo assim');

  const list = main(await html(admin, '/features'));
  expect(list).toContain('Nova área');
  expect(list).toContain(`href="/f/${featureId}/edit"`);
  const change = { area: id, name: 'Fila' };
  expect((await admin.post(`/f/${featureId}/edit`, change)).status).toBe(302);
  expect((await admin.post(`/areas/${id}`, { name: 'Atendimento' })).status).toBe(302);
  const after = main(await html(member, '/features'));
  expect(after).toContain('Atendimento');
  expect(after).toContain('Fila');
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

test('the timeline groups by month and offers older ones', async () => {
  const f = await makeFeature(db, { name: 'Pagamento', area: 'Caixa' });
  await inForce(f.id, { decidedOn: { date: '2026-03-12', precision: 'day' } });
  await inForce(f.id, { title: 'Sem data', decidedOn: null });
  for (let i = 0; i < 50; i++)
    await createDecision(
      db,
      actorOf(ana),
      draft({ featureId: f.id, decidedOn: { date: '2025-02-03', precision: 'day' } }),
    );
  const filter = `area=${f.areaId}&feature=${f.id}`;
  const first = main(await html(member, `/timeline?${filter}`));
  expect(first).toContain('março de 2026');
  expect(first).toContain('data do registro');
  expect(first).toContain('Última decisão');
  expect(first.match(/<li/g)).toHaveLength(50);
  const older = /href="(\/timeline\?[^"]*after=[^"]*)"[^>]*>\s*Mais antigas/.exec(first)?.[1] ?? '';
  expect(older).toContain(`area=${f.areaId}`);
  expect(older).toContain(`feature=${f.id}`);
  const rest = main(await html(member, older.replaceAll('&amp;', '&')));
  expect(rest.match(/<li/g)).toHaveLength(2);
  expect(rest).not.toContain('Mais antigas');
});

test('the timeline has a menu item, shows the feature and says when nothing matches', async () => {
  const f = await makeFeature(db, { name: 'Troco', area: 'Caixa 2' });
  const nothing = await html(member, `/timeline?feature=${f.id}`);
  expect(nothing).toMatch(/href="\/timeline" aria-current="page"/);
  expect(main(nothing)).toContain('Nenhuma decisão com esses filtros.');
  await inForce(f.id);
  expect(main(await html(member, '/timeline'))).toContain(`href="/f/${f.id}"`);
  // Without a filter there is no single "last decision" to tell.
  expect(main(await html(member, '/timeline'))).not.toContain('Última decisão');
});

test('the features page tells a feature in use without decisions from a quiet one', async () => {
  const [used, quiet] = [await makeFeature(db), await makeFeature(db)];
  const old = { decidedOn: { date: '2024-05-01', precision: 'day' as const } };
  for (const f of [used, quiet]) await inForce(f.id, old);
  const before = { createdAt: new Date(Date.now() - 2 * 86_400_000) };
  await db.update(decisions).set(before).where(eq(decisions.featureId, used.id));
  await markConsulted(db, used.id, dayOf(new Date(), 'UTC'));
  const page = main(await html(member, '/features'));
  const row = (id: number) => page.split('<li').find((li) => li.includes(`/f/${id}"`));
  expect(row(used.id)).toContain('Em uso, sem decisão nova');
  expect(row(quiet.id)).toContain('Parada');
});

test('everything on the map is also in text', async () => {
  const f = await makeFeature(db, { name: 'Gorjeta', area: 'Conta' });
  const base = await makeFeature(db, { name: 'Taxa', area: 'Conta' });
  const recent = {
    decidedOn: { date: dayOf(new Date(), 'America/Sao_Paulo'), precision: 'day' as const },
  };
  const d = await inForce(f.id, recent);
  const other = await inForce(base.id, recent);
  await linkDecisions(db, actorOf(ana), d.number, other.number, 'depends_on');
  const page = main(await html(member, '/features/map'));
  const node = new RegExp(`<a[^>]*href="/f/${f.id}"[^>]*aria-label="([^"]*)"`).exec(page)?.[1];
  expect(node).toMatch(/^Gorjeta: Registrada, 1 decisão, última decisão hoje$/i);
  const summary = page.split(`id="node-${f.id}"`)[1]?.split('id="node-')[0] ?? '';
  expect(summary).toContain('Gorjeta');
  expect(summary).toContain('Registrada');
  expect(summary).toMatch(/Depende de[\s\S]*Taxa/);
  expect(summary).toContain(`href="/f/${f.id}"`);
  expect(page).toContain('Só aparecem features cadastradas');
});

test('a feature that only waits for an approval is not called complete', async () => {
  const fresh = await testDb();
  const app = testApp(fresh);
  const bia = await makePerson(fresh, { name: 'Bia' });
  const f = await makeFeature(fresh, { name: 'Troco' });
  const asked = draft({ featureId: f.id, approverIds: [bia.id] });
  const d = await createDecision(fresh, actorOf(bia), asked);
  const page = await (await (await webClient(app, fresh, bia.id)).get('/features/map')).text();
  const list = page.slice(page.indexOf('<main'), page.indexOf('<section class="canvas"'));
  expect(list).not.toContain('Nada pendente');
  expect(list).toContain('Aguardando aprovação');
  expect(list).toContain(`href="/d/${d.number}"`);
  expect(list).toContain('falta: Bia');
});

test('the list stays short: one group open at a time, the others folded with a count', async () => {
  const page = main(await html(member, '/features/map'));
  const list = page.split('<section class="canvas"')[0] ?? '';
  const groups = list.match(/<details[^>]*>/g) ?? [];
  expect(groups.length).toBeGreaterThan(1);
  expect(groups.filter((g) => g.includes('open'))).toHaveLength(1);
  expect(groups.every((g) => g.includes('name="todo"'))).toBe(true);
});

test('the map offers a way to each feature, and what needs a script starts hidden', async () => {
  const f = await makeFeature(db, { name: 'Gaveta', area: 'Caixa 9' });
  const page = main(await html(member, '/features/map'));
  expect(page).toMatch(/<div class="map-tools"[^>]* hidden/);
  expect(page).toContain('Ir para uma feature');
  const node = page.split('<a').find((a) => a.includes(`data-pop="node-${f.id}"`));
  expect(node).toContain('data-name="Gaveta"');
  expect(node).toContain('data-sub="Caixa 9 · Sem decisão"');
  expect((await member.get('/board.js')).headers.get('content-type')).toContain('javascript');
});

test('a hostile or long name is cut in the drawing and whole in the summary', async () => {
  const name = '<script>alert(1)</script> Cadastro de produtos';
  const f = await makeFeature(db, { name });
  const page = main(await html(member, '/features/map'));
  expect(page).not.toContain('<script>alert');
  expect(page).toContain('&lt;script&gt;alert(1)&lt;…');
  const summary = page.split(`id="node-${f.id}"`)[1] ?? '';
  expect(summary).toContain('Cadastro de produtos');
});

test('each missing item leads to what fixes it', async () => {
  const [empty, late] = [await makeFeature(db), await makeFeature(db)];
  const why = await inForce(late.id, { title: 'Falta o motivo', rationale: null });
  const old = await inForce(late.id, { title: 'Pedido parado' });
  const { retirementId } = await proposeRevocation(db, actorOf(ana), old.number, 'Saiu do ar');
  await db
    .update(retirements)
    .set({ createdAt: new Date(Date.now() - 15 * 86_400_000) })
    .where(eq(retirements.id, retirementId));
  const page = main(await html(member, '/features/map'));
  const list = page.slice(page.indexOf('O que falta'), page.indexOf('<svg class="map"'));
  const item = (href: string) =>
    list.split('<li').find((li) => li.includes(`href="${href}"`)) ?? '';
  expect(item(`/new?feature=${empty.id}`)).toContain('Registrar decisão');
  expect(item(`/d/${why.number}`)).toContain('Completar o porquê');
  expect(item(`/d/${old.number}`)).toContain('falta: Ana');
});

test('nothing registered: the page explains instead of drawing an empty map', async () => {
  const fresh = await testDb();
  const someone = await makePerson(fresh, { lang: 'pt-BR' });
  const client = await webClient(testApp(fresh), fresh, someone.id);
  const page = main(await html(client, '/features/map'));
  expect(page).toContain('Peça a um administrador');
  expect(page).not.toContain('class="map"');
});

test('list and map lead to each other', async () => {
  await makeFeature(db);
  expect(main(await html(member, '/features'))).toMatch(/href="\/features\/map"/);
  expect(main(await html(member, '/features/map'))).toMatch(
    /href="\/features\/map" aria-current="page"/,
  );
});
