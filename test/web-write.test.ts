import { beforeAll, expect, test } from 'bun:test';
import type { Hono } from 'hono';
import type { Db } from '../src/db/client';
import { linkDecisions } from '../src/decisions/links';
import { getDecision } from '../src/decisions/read';
import { approve } from '../src/decisions/respond';
import { supersede } from '../src/decisions/retire';
import { createDecision, reviseDecision } from '../src/decisions/write';
import { listPeople } from '../src/people';
import { listContext } from '../src/taxonomy';
import { testApp, webClient } from './http-support';
import { actorOf, draft, makeFeature, makePerson, testDb } from './support';

type Person = Awaited<ReturnType<typeof makePerson>>;
type Web = Awaited<ReturnType<typeof webClient>>;
let db: Db;
let app: Hono;
let ana: Person;
let beto: Person;
let chefe: Person;
let asAna: Web;
let asBeto: Web;
let asChefe: Web;

beforeAll(async () => {
  db = await testDb();
  app = testApp(db);
  ana = await makePerson(db, { name: 'Ana' });
  beto = await makePerson(db, { name: 'Beto' });
  chefe = await makePerson(db, { name: 'Chefe', role: 'admin' });
  asAna = await webClient(app, db, ana.id);
  asBeto = await webClient(app, db, beto.id);
  asChefe = await webClient(app, db, chefe.id);
}, 120_000);

const text = async (res: Response) =>
  (await res.text())
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const numberIn = (res: Response) =>
  Number(/^\/d\/(\d+)/.exec(res.headers.get('location') ?? '')?.[1]);

/** The smallest form a person can send. */
const fields = (over: Record<string, string | string[]>) => ({
  title: 'Título',
  choice: 'Escolha',
  rationale: 'Porque sim',
  checked: '1',
  ...over,
});

/** A decision in force, approved by Ana. */
async function inForce(over: Partial<Parameters<typeof draft>[0]> = {}) {
  const featureId = over.featureId ?? (await makeFeature(db)).id;
  const input = draft({ approverIds: [ana.id], ...over, featureId });
  const d = await createDecision(db, actorOf(ana), input);
  await approve(db, actorOf(ana), d.number, d.revisionId);
  return { ...d, input };
}

test('a decision not to do something goes from form to in force', async () => {
  const f = await makeFeature(db);
  const page = await (await asAna.get(`/new?feature=${f.id}&title=Oi`)).text();
  expect(page).toContain('value="Oi"');
  expect(page).toMatch(new RegExp(`<option value="${f.id}" selected`));
  const res = await asAna.post(
    '/new',
    fields({
      feature: String(f.id),
      title: 'Decidimos não oferecer fiado',
      choice: 'Não oferecer',
      option_text: ['Oferecer com limite', ''],
      option_reason: ['Risco de calote', ''],
      option_state: ['discarded', 'discarded'],
      premise: ['Clientes pagam na hora', ''],
      source_kind: ['meeting', 'other'],
      source_url: ['https://example.com/ata', ''],
      source_excerpt: ['melhor não', ''],
      link_kind: ['pr', 'pr'],
      link_url: ['', ''],
      decided_person: String(ana.id),
      decided_on: '2026-02-10',
      decided_month: '1',
      approver: [String(ana.id)],
      participant: [String(beto.id)],
      squad: 'Loja',
    }),
  );
  expect(res.status).toBe(302);
  const n = numberIn(res);
  const d = await getDecision(db, n);
  expect(d).toMatchObject({
    status: 'awaiting',
    recordedVia: 'web',
    squad: 'Loja',
    current: {
      options: [{ text: 'Oferecer com limite', discarded: true, reason: 'Risco de calote' }],
      premises: ['Clientes pagam na hora'],
      sources: [{ kind: 'meeting', url: 'https://example.com/ata', excerpt: 'melhor não' }],
      decidedBy: { personId: ana.id },
      decidedOn: { date: '2026-02-10', precision: 'month' },
    },
    links: [],
  });
  expect(d.participants.map((p) => p.person.id)).toEqual([beto.id]);
  const done = await asAna.post(`/d/${n}/approve`, { revision: String(d.current.id) });
  expect(done.status).toBe(302);
  expect(await text(await asAna.get(done.headers.get('location') ?? ''))).toContain('Vigente');
});

test('a mistake in the form keeps what was typed', async () => {
  const f = await makeFeature(db);
  const res = await asAna.post(
    '/new',
    fields({
      feature: String(f.id),
      title: 'Meu título',
      link_kind: 'pr',
      link_url: 'javascript:alert(1)',
      rationale: 'Texto longo que não quero perder',
    }),
  );
  expect(res.status).toBe(422);
  const html = await res.text();
  expect(html).toContain('Meu título');
  expect(html).toContain('Texto longo que não quero perder');
  expect(html).toContain('Confira este campo');
});

test('a new feature can be created on the way, after checking similar names', async () => {
  const f = await makeFeature(db, { name: 'Gorjeta', area: 'Salão' });
  const form = fields({
    new_feature: 'Gorjetas',
    new_area: String(f.areaId),
    title: 'Dez por cento',
  });
  const asked = await asAna.post('/new', form);
  expect(asked.status).toBe(422);
  expect(await asked.text()).toContain('Gorjeta');
  const made = await asAna.post('/new', { ...form, feature_confirmed: 'Gorjetas' });
  expect((await getDecision(db, numberIn(made))).feature.name).toBe('Gorjetas');
});

test('similar decisions of the feature are shown once before saving', async () => {
  const old = await inForce({ title: 'Taxa de entrega fixa' });
  const form = fields({ feature: String(old.input.featureId), title: 'Taxa de entrega variável' });
  const warned = await asAna.post('/new', { ...form, checked: '' });
  expect(warned.status).toBe(200);
  const html = await warned.text();
  expect(html).toContain('Taxa de entrega fixa');
  expect(html).toContain(`/d/${old.number}/supersede`);
  expect(html).toContain('name="checked" value="1"');
  expect((await asAna.post('/new', form)).status).toBe(302);
});

test('approving an outdated text is refused and shows the current one', async () => {
  const f = await makeFeature(db);
  const input = draft({ featureId: f.id, approverIds: [ana.id] });
  const d = await createDecision(db, actorOf(beto), input);
  await reviseDecision(db, actorOf(beto), d.number, { ...input, choice: 'Outra' }, d.revisionId);
  const res = await asAna.post(`/d/${d.number}/approve`, { revision: String(d.revisionId) });
  expect(res.status).toBe(409);
  const seen = await text(res);
  expect(seen).toContain('O texto mudou');
  expect(seen).toContain('Outra');
  expect((await getDecision(db, d.number)).status).toBe('awaiting');
});

test('an edit conflict keeps the typed text and shows the current version', async () => {
  const f = await makeFeature(db);
  const input = draft({ featureId: f.id, approverIds: [ana.id] });
  const d = await createDecision(db, actorOf(ana), input);
  const form = (await (await asAna.get(`/d/${d.number}/edit`)).text()) ?? '';
  expect(form).toContain(`name="base" value="${d.revisionId}"`);
  const other = { ...input, choice: 'Escolha do outro' };
  const r = await reviseDecision(db, actorOf(ana), d.number, other, d.revisionId);
  const mine = fields({
    feature: String(f.id),
    choice: 'Escolha minha',
    approver: String(ana.id),
    base: String(d.revisionId),
  });
  const res = await asAna.post(`/d/${d.number}/edit`, mine);
  expect(res.status).toBe(409);
  const html = await res.text();
  expect(html).toContain('Escolha minha');
  expect(html).toContain('Escolha do outro');
  expect(html).toContain(`name="base" value="${r.revisionId}"`);
  const again = await asAna.post(`/d/${d.number}/edit`, { ...mine, base: String(r.revisionId) });
  expect(again.status).toBe(302);
});

test('contesting and revoking need a reason', async () => {
  const f = await makeFeature(db);
  const d = await createDecision(
    db,
    actorOf(beto),
    draft({ featureId: f.id, approverIds: [ana.id] }),
  );
  const revision = String(d.revisionId);
  expect((await asAna.post(`/d/${d.number}/contest`, { revision, reason: ' ' })).status).toBe(422);
  const ok = await asAna.post(`/d/${d.number}/contest`, { revision, reason: 'Faltou o jurídico' });
  expect(ok.status).toBe(302);
  expect(await text(await asBeto.get(`/d/${d.number}`))).toContain('Faltou o jurídico');
  const live = await inForce();
  expect((await asBeto.post(`/d/${live.number}/revoke`, { reason: '' })).status).toBe(422);
  expect((await asBeto.post(`/d/${live.number}/revoke`, { reason: 'Saiu do ar' })).status).toBe(
    302,
  );
  const request = (await getDecision(db, live.number)).requests[0];
  const released = await asAna.post(`/retirements/${request?.retirementId}`, {
    verdict: 'approve',
    back: String(live.number),
  });
  expect(released.status).toBe(302);
  expect((await getDecision(db, live.number)).status).toBe('revoked');
});

test('buttons show only for who can act, and the server checks anyway', async () => {
  const f = await makeFeature(db);
  const d = await createDecision(
    db,
    actorOf(ana),
    draft({ featureId: f.id, approverIds: [ana.id], participantIds: [beto.id] }),
  );
  const path = `/d/${d.number}`;
  const revision = String(d.revisionId);
  const forAna = await (await asAna.get(path)).text();
  const forBeto = await (await asBeto.get(path)).text();
  expect(forAna).toContain(`action="${path}/approve"`);
  expect(forAna).toContain(`href="${path}/edit"`);
  expect(forAna).not.toContain(`action="${path}/ack"`);
  expect(forBeto).not.toContain(`action="${path}/approve"`);
  expect(forBeto).not.toContain(`href="${path}/edit"`);
  expect(forBeto).not.toContain(`action="${path}/approvers"`);
  expect(forBeto).toContain(`action="${path}/ack"`);
  expect((await asBeto.post(`${path}/approve`, { revision })).status).toBe(403);
  expect((await asBeto.get(`${path}/edit`)).status).toBe(403);
  expect((await asBeto.post(`${path}/approvers`, { approver: String(beto.id) })).status).toBe(403);
  expect((await asBeto.post(`${path}/ack`, { revision })).status).toBe(302);
  expect(await (await asBeto.get(path)).text()).not.toContain(`action="${path}/ack"`);
});

test('the old approver sees both decisions side by side and releases', async () => {
  const old = await inForce({ title: 'Regra um', choice: 'Escolha velha' });
  const form = await (await asBeto.get(`/d/${old.number}/supersede`)).text();
  expect(form).toContain('Escolha velha');
  const made = await asBeto.post(
    `/d/${old.number}/supersede`,
    fields({
      feature: String(old.input.featureId),
      title: 'Regra dois',
      choice: 'Escolha nova',
      approver: String(beto.id),
    }),
  );
  const n = numberIn(made);
  const d = await getDecision(db, n);
  await asBeto.post(`/d/${n}/approve`, { revision: String(d.current.id) });
  expect((await getDecision(db, n)).status).toBe('awaiting');
  expect(await text(await asAna.get('/queue'))).toContain('Regra dois');
  const page = await asAna.get(`/d/${n}`);
  const html = await page.text();
  expect(html).toContain('Escolha velha');
  expect(html).toContain('Escolha nova');
  const id = d.replaces?.retirementId;
  expect(html).toContain(`action="/retirements/${id}"`);
  expect(await (await asBeto.get(`/d/${n}`)).text()).not.toContain(`action="/retirements/${id}"`);
  const seen = { verdict: 'approve', revision: String(d.current.id), back: String(n) };
  expect((await asBeto.post(`/retirements/${id}`, seen)).status).toBe(403);
  expect((await asChefe.post(`/retirements/${id}`, seen)).status).toBe(422);
  expect((await asAna.post(`/retirements/${id}`, seen)).status).toBe(302);
  expect((await getDecision(db, n)).status).toBe('in_force');
  expect((await getDecision(db, old.number)).status).toBe('superseded');
});

test('the queue lists what each person owes, and says when it is empty', async () => {
  const caio = await makePerson(db, { name: 'Caio' });
  const web = await webClient(app, db, caio.id);
  expect(await text(await web.get('/queue'))).toContain('Nada esperando por você');
  const f = await makeFeature(db);
  const mk = (over: object, by = ana) =>
    createDecision(db, actorOf(by), draft({ featureId: f.id, ...over }));
  await mk({ title: 'Para aprovar', approverIds: [caio.id] });
  await inForce({ title: 'Para saber', participantIds: [caio.id], featureId: f.id });
  await mk({ title: 'Sem porquê', rationale: null, decidedBy: { personId: caio.id } });
  const live = await inForce({ title: 'Para liberar', featureId: f.id });
  await db.execute(
    `update approvers set person_id = ${caio.id} where decision_id = ${live.number}`,
  );
  await supersede(
    db,
    actorOf(ana),
    live.number,
    draft({ featureId: f.id, title: 'Substituta', approverIds: [ana.id] }),
  );
  const seen = await text(await web.get('/queue'));
  for (const part of ['Para aprovar', 'Para saber', 'Sem porquê', 'Substituta']) {
    expect(seen).toContain(part);
  }
});

test('a decision that needs two things from one person is one line in the queue', async () => {
  const dora = await makePerson(db, { name: 'Dora' });
  const web = await webClient(app, db, dora.id);
  const f = await makeFeature(db);
  const over = { featureId: f.id, title: 'Duas pendências', rationale: null };
  const d = await createDecision(db, actorOf(ana), draft({ ...over, approverIds: [dora.id] }));
  const page = await (await web.get('/queue')).text();
  expect(page.split(`href="/d/${d.number}"`).length - 1).toBe(1);
  expect(page).toContain('Falta o porquê');
  expect(page).toContain('<span class="count">1</span>');
});

test('optional context is folded away in a new decision and open when it has content', async () => {
  const fold = /<details class="more"( open="")?>/;
  expect(fold.exec(await (await asAna.get('/new')).text())?.[1]).toBeUndefined();
  const d = await createDecision(
    db,
    actorOf(ana),
    draft({ featureId: (await makeFeature(db)).id, approverIds: [ana.id], premises: ['Uma'] }),
  );
  expect(fold.exec(await (await asAna.get(`/d/${d.number}/edit`)).text())?.[1]).toBe(' open=""');
});

test('a missing rationale is answered on the page and approved apart', async () => {
  const d = await inForce({ rationale: null });
  const res = await asBeto.post(`/d/${d.number}/rationale`, {
    base: String(d.revisionId),
    rationale: 'Agora lembrei',
  });
  expect(res.status).toBe(302);
  const view = await getDecision(db, d.number);
  expect(view.proposed?.rationale).toBe('Agora lembrei');
  const html = await (await asAna.get(`/d/${d.number}`)).text();
  expect(html).toContain(`name="revision" value="${view.proposed?.id}"`);
  await asAna.post(`/d/${d.number}/approve`, { revision: String(view.proposed?.id) });
  expect((await getDecision(db, d.number)).current.rationale).toBe('Agora lembrei');
});

test('approvers, details and links can be organized', async () => {
  const f = await makeFeature(db);
  const other = await makeFeature(db);
  const d = await createDecision(
    db,
    actorOf(ana),
    draft({ featureId: f.id, approverIds: [ana.id] }),
  );
  const path = `/d/${d.number}`;
  expect((await asAna.post(`${path}/approvers`, { approver: String(beto.id) })).status).toBe(302);
  const meta = {
    feature: String(other.id),
    squad: 'Salão',
    participant: [String(ana.id)],
    link_kind: ['pr', 'pr'],
    link_url: ['https://example.com/pr/1', ''],
  };
  expect((await asBeto.post(`${path}/metadata`, meta)).status).toBe(302);
  const base = await inForce();
  const link = { kind: 'depends_on', to: `D-${base.number}` };
  expect((await asBeto.post(`${path}/links`, link)).status).toBe(302);
  const view = await getDecision(db, d.number);
  expect(view).toMatchObject({
    feature: { id: other.id },
    squad: 'Salão',
    links: [{ kind: 'pr', url: 'https://example.com/pr/1' }],
    related: [{ number: base.number }],
  });
  expect(view.approvers.map((a) => a.person.id)).toEqual([beto.id]);
  await asBeto.post(`${path}/links`, { ...link, remove: '1' });
  expect((await getDecision(db, d.number)).related).toEqual([]);
});

test('admins import people and areas, merge features and hide text', async () => {
  const people = await asChefe.post('/admin/people', {
    csv: 'email;nome\nnova@example.com;"Silva; Nova"\r\nana2@example.com;Ana Dois',
  });
  expect(people.status).toBe(302);
  expect((await listPeople(db, 'nova@')).map((p) => p.name)).toEqual(['Silva; Nova']);
  await asChefe.post('/admin/areas', { names: 'Delivery\nEstoque\n\n' });
  const areas = (await listContext(db)).areas.map((a) => a.name);
  expect(areas).toContain('Delivery');
  expect(areas).toContain('Estoque');
  const [a, b] = [await makeFeature(db), await makeFeature(db)];
  await asChefe.post('/admin/features', {
    action: 'merge',
    feature: String(a.id),
    into: String(b.id),
  });
  expect((await listContext(db)).features.map((f) => f.id)).not.toContain(a.id);
  const d = await inForce({ rationale: 'cpf 123' });
  expect(await (await asChefe.get(`/d/${d.number}/history`)).text()).toContain('/admin/redact');
  const hide = { revision: String(d.revisionId), field: 'rationale', back: String(d.number) };
  expect((await asChefe.post('/admin/redact', { ...hide, reason: '' })).status).toBe(422);
  expect((await asChefe.post('/admin/redact', { ...hide, reason: 'Dado pessoal' })).status).toBe(
    302,
  );
  expect(await text(await asBeto.get(`/d/${d.number}`))).toContain('ocultado por um administrador');
});

test('administration is closed to members', async () => {
  for (const p of ['/admin/people', '/admin/areas', '/admin/features']) {
    expect((await asBeto.get(p)).status).toBe(403);
    expect((await asBeto.post(p, { names: 'X' })).status).toBe(403);
    expect((await asChefe.get(p)).status).toBe(200);
  }
  expect((await asBeto.post('/admin/redact', { revision: '1' })).status).toBe(403);
  expect(await (await asBeto.get('/')).text()).not.toContain('/admin/people');
});

test('malformed forms are refused, never a server error', async () => {
  const d = await inForce();
  await linkDecisions(db, actorOf(ana), d.number, (await inForce()).number, 'conflicts_with');
  for (const [path, form] of [
    [`/d/${d.number}/approve`, { revision: 'abc' }],
    [`/d/${d.number}/links`, { kind: 'nope', to: 'x' }],
    [`/d/${d.number}/rationale`, {}],
    ['/retirements/abc', {}],
    ['/new', { feature: 'x', decided_on: '31/12/2026' }],
  ] as const) {
    const { status } = await asAna.post(path, form);
    expect([path, status >= 400 && status < 500]).toEqual([path, true]);
  }
});

test('loss of access, merges and redactions have a confirmation prompt', async () => {
  const people = await (await asChefe.get('/admin/people')).text();
  expect(people).toContain('data-confirm="Desativar o acesso de Ana?"');
  expect(people).toContain('data-confirm="Remover as permissões de administrador de Chefe?"');
  expect(people).toContain('aria-labelledby="question"');
  const features = await (await asChefe.get('/admin/features')).text();
  expect(features).toContain('data-confirm="Mesclar as duas features?');
  const d = await inForce();
  const history = await (await asChefe.get(`/d/${d.number}/history`)).text();
  expect(history).toContain('data-confirm="Ocultar os campos selecionados em definitivo?"');
});
