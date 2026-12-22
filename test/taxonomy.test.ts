import { beforeAll, expect, test } from 'bun:test';
import type { Db } from '../src/db/client';
import { sessions } from '../src/db/schema';
import { getDecision } from '../src/decisions/read';
import { createDecision } from '../src/decisions/write';
import { invitePeople, listPeople, setPersonActive, setPersonRole } from '../src/people';
import {
  createAreas,
  createFeature,
  listContext,
  mergeFeatures,
  parseCsv,
  renameFeature,
} from '../src/taxonomy';
import { actorOf, draft, errorCode, makeFeature, makePerson, testDb } from './support';

let db: Db;
let member: Awaited<ReturnType<typeof makePerson>>;
let admin: typeof member;

beforeAll(async () => {
  db = await testDb();
  member = await makePerson(db, { name: 'Beto' });
  admin = await makePerson(db, { name: 'Duda', role: 'admin' });
}, 120_000);

test('a similar feature is offered before a new one is created', async () => {
  const cupom = await makeFeature(db, { name: 'Cupom', area: 'Loja Online' });
  const input = { areaId: cupom.areaId, name: 'Cupons' };
  const first = await createFeature(db, actorOf(member, 'agent'), { ...input, confirmed: false });
  expect(first).toEqual({ similar: [{ id: cupom.id, name: 'Cupom', area: 'Loja Online' }] });
  const second = await createFeature(db, actorOf(member, 'agent'), { ...input, confirmed: true });
  expect(second).toMatchObject({ created: { name: 'Cupons' } });
});

test('the same name never becomes a second feature', async () => {
  const f = await makeFeature(db, { name: 'Comissão' });
  const again = await createFeature(db, actorOf(member), {
    areaId: f.areaId,
    name: ' COMISSAO ',
    confirmed: true,
  });
  expect(again).toMatchObject({ similar: [{ id: f.id }] });
});

test('merging moves decisions and keeps the old name as an alias', async () => {
  const from = await makeFeature(db, { name: 'Descontos' });
  const into = await makeFeature(db, { name: 'Promoções' });
  const d = await createDecision(db, actorOf(member), draft({ featureId: from.id }));
  await mergeFeatures(db, actorOf(member), from.id, into.id);
  expect((await getDecision(db, d.number)).feature.id).toBe(into.id);
  const ctx = await listContext(db);
  expect(ctx.features.map((f) => f.id)).not.toContain(from.id);
  expect(ctx.features.find((f) => f.id === into.id)?.aliases).toEqual(['Descontos']);
  const late = await createDecision(db, actorOf(member), draft({ featureId: from.id }));
  expect((await getDecision(db, late.number)).feature.id).toBe(into.id);
  expect(await errorCode(mergeFeatures(db, actorOf(member), into.id, into.id))).toBe('invalid');
});

test('renaming keeps the previous name as an alias', async () => {
  const f = await makeFeature(db, { name: 'Frete' });
  await renameFeature(db, actorOf(member), f.id, 'Entrega');
  const found = (await listContext(db)).features.find((x) => x.id === f.id);
  expect(found).toMatchObject({ name: 'Entrega', aliases: ['Frete'] });
});

test('only admins manage areas and people', async () => {
  const m = actorOf(member);
  expect(await errorCode(createAreas(db, m, ['X']))).toBe('forbidden');
  expect(await errorCode(invitePeople(db, m, [{ email: 'a@example.com', name: 'A' }]))).toBe(
    'forbidden',
  );
  expect(await errorCode(setPersonRole(db, m, member.id, 'admin'))).toBe('forbidden');
  expect(await errorCode(setPersonActive(db, m, admin.id, false))).toBe('forbidden');
});

test('invites skip people who already exist, whatever the case', async () => {
  const a = actorOf(admin);
  const rows = [{ email: 'Nova@Example.com ', name: 'Nova' }];
  expect(await invitePeople(db, a, rows)).toEqual({ created: 1, existing: 0 });
  expect(await invitePeople(db, a, rows)).toEqual({ created: 0, existing: 1 });
  expect((await listPeople(db, 'nov')).map((p) => p.email)).toEqual(['nova@example.com']);
  expect(await errorCode(invitePeople(db, a, [{ email: 'nada', name: 'x' }]))).toBe('invalid');
});

test('deactivating ends sessions, and the last admin cannot go', async () => {
  const p = await makePerson(db);
  const expiresAt = new Date(Date.now() + 60_000);
  await db.insert(sessions).values({ tokenHash: 'h', personId: p.id, kind: 'web', expiresAt });
  await setPersonActive(db, actorOf(admin), p.id, false);
  expect((await db.select().from(sessions))[0]?.revokedAt).toBeInstanceOf(Date);
  expect(await errorCode(setPersonActive(db, actorOf(admin), admin.id, false))).toBe('invalid');
  expect(await errorCode(setPersonRole(db, actorOf(admin), admin.id, 'member'))).toBe('invalid');
});

test('csv from excel is read right', () => {
  expect(parseCsv('\uFEFFana@example.com;"Silva; Ana"\r\nb@example.com;"Beto ""B"""\n\n')).toEqual([
    ['ana@example.com', 'Silva; Ana'],
    ['b@example.com', 'Beto "B"'],
  ]);
  expect(parseCsv('a@example.com,"Silva, Ana"')).toEqual([['a@example.com', 'Silva, Ana']]);
});
