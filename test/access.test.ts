import { beforeAll, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { admit } from '../src/auth/google';
import type { Db } from '../src/db/client';
import { people } from '../src/db/schema';
import { addLink, linkDecisions, unlinkDecisions } from '../src/decisions/links';
import { acknowledge, approve } from '../src/decisions/respond';
import { proposeRevocation, supersede } from '../src/decisions/retire';
import {
  completeRationale,
  createDecision,
  reviseDecision,
  setApprovers,
  updateMetadata,
} from '../src/decisions/write';
import { loadEnv } from '../src/env';
import { invitePeople, setPersonRole } from '../src/people';
import { createAreas, createFeature, mergeFeatures, updateFeature } from '../src/taxonomy';
import { agentClient, testApp, testEnv } from './http-support';
import { actorOf, draft, errorCode, makeFeature, makePerson, testDb } from './support';

type Person = Awaited<ReturnType<typeof makePerson>>;
let db: Db;
let reader: Person;
let member: Person;
let manager: Person;
let admin: Person;

beforeAll(async () => {
  db = await testDb();
  reader = await makePerson(db, { name: 'Lia', role: 'reader' });
  member = await makePerson(db, { name: 'Ana', role: 'member' });
  manager = await makePerson(db, { name: 'Gil', role: 'manager' });
  admin = await makePerson(db, { name: 'Chefe', role: 'admin' });
}, 120_000);

const inForce = async (over: Partial<Parameters<typeof draft>[0]> = {}) => {
  const featureId = (await makeFeature(db)).id;
  const input = draft({ approverIds: [member.id], ...over, featureId });
  const d = await createDecision(db, actorOf(member), input);
  await approve(db, actorOf(member), d.number, d.revisionId);
  return { ...d, featureId };
};

test('a reader changes nothing, on the site or through an agent', async () => {
  const d = await inForce();
  const other = await inForce();
  const input = draft({ featureId: d.featureId, approverIds: [member.id] });
  const area = (await makeFeature(db)).areaId;
  for (const via of ['web', 'agent'] as const) {
    const r = actorOf(reader, via);
    const tries = [
      createDecision(db, r, input),
      supersede(db, r, d.number, input),
      reviseDecision(db, r, d.number, input, d.revisionId),
      proposeRevocation(db, r, d.number, 'Não vale mais'),
      setApprovers(db, r, d.number, [reader.id]),
      updateMetadata(db, r, d.number, { squad: 'X' }),
      linkDecisions(db, r, d.number, other.number, 'depends_on'),
      unlinkDecisions(db, r, d.number, other.number, 'depends_on'),
      addLink(db, r, d.number, { kind: 'pr', url: 'https://example.com/1' }),
      createFeature(db, r, { areaId: area, name: 'Nova', confirmed: true }),
    ];
    const codes = await Promise.all(tries.map(errorCode));
    expect(codes).toEqual(tries.map(() => 'forbidden'));
  }
});

test('a reader still answers when someone asks them', async () => {
  const featureId = (await makeFeature(db)).id;
  const input = draft({ featureId, approverIds: [reader.id], rationale: null });
  const d = await createDecision(db, actorOf(member), input);
  const { revisionId } = await completeRationale(
    db,
    actorOf(reader),
    d.number,
    'Porque sim',
    d.revisionId,
  );
  expect((await approve(db, actorOf(reader), d.number, revisionId)).status).toBe('in_force');
  const known = await inForce({ participantIds: [reader.id] });
  await acknowledge(db, actorOf(reader), known.number, known.revisionId);
  const elsewhere = await inForce({ rationale: null });
  const guess = completeRationale(
    db,
    actorOf(reader),
    elsewhere.number,
    'Acho que',
    elsewhere.revisionId,
  );
  expect(await errorCode(guess)).toBe('forbidden');
});

test('a manager looks after areas, features and invitations, not after access', async () => {
  const m = actorOf(manager);
  await createAreas(db, m, ['Financeiro']);
  const [a, b] = [await makeFeature(db), await makeFeature(db)];
  await updateFeature(db, m, a.id, { name: 'Outro nome', areaId: a.areaId });
  await mergeFeatures(db, m, a.id, b.id);
  const invited = await invitePeople(
    db,
    m,
    [{ email: 'novo@example.com', name: 'Novo' }],
    'reader',
  );
  expect(invited.created).toBe(1);
  const [row] = await db.select().from(people).where(eq(people.email, 'novo@example.com'));
  expect(row?.role).toBe('reader');
  const someone = [{ email: 'chefe2@example.com', name: 'Chefe 2' }];
  for (const role of ['manager', 'admin'] as const) {
    expect(await errorCode(invitePeople(db, m, someone, role))).toBe('forbidden');
  }
  expect(await errorCode(setPersonRole(db, m, manager.id, 'admin'))).toBe('forbidden');
});

test('members do not reorganize the product or invite', async () => {
  const m = actorOf(member);
  const [a, b] = [await makeFeature(db), await makeFeature(db)];
  const tries = [
    createAreas(db, m, ['X']),
    updateFeature(db, m, a.id, { name: 'X', areaId: a.areaId }),
    mergeFeatures(db, m, a.id, b.id),
    invitePeople(db, m, [{ email: 'x@example.com', name: 'X' }]),
  ];
  const codes = await Promise.all(tries.map(errorCode));
  expect(codes).toEqual(tries.map(() => 'forbidden'));
});

test('the last administrator keeps the role, whatever the new one would be', async () => {
  for (const role of ['reader', 'member', 'manager'] as const) {
    expect(await errorCode(setPersonRole(db, actorOf(admin), admin.id, role))).toBe('invalid');
  }
  await setPersonRole(db, actorOf(admin), manager.id, 'manager');
});

test('the API refuses what the profile does not allow', async () => {
  const app = testApp(db);
  const asReader = await agentClient(app, db, reader.id);
  const featureId = (await makeFeature(db)).id;
  const res = await asReader('POST', '/decisions', draft({ featureId, approverIds: [member.id] }));
  expect(res.status).toBe(403);
  expect((await asReader('GET', '/me')).body.role).toBe('reader');
});

test('whoever signs in for the first time gets the profile chosen for newcomers', async () => {
  const who = { email: 'primeira@example.com', name: 'Primeira' };
  const env = testEnv({ DEFAULT_ROLE: 'reader' });
  expect((await admit(db, env, who))?.role).toBe('reader');
  expect((await admit(db, testEnv(), { ...who, email: 'b@example.com' }))?.role).toBe('member');
  const boss = { email: 'chefe@example.com', name: 'Chefe' };
  expect((await admit(db, env, boss))?.role).toBe('admin');
  const bad = { DATABASE_URL: 'x', PUBLIC_URL: 'http://x.example', DEV_LOGIN: '1' };
  expect(() => loadEnv({ ...bad, DEFAULT_ROLE: 'admin' })).toThrow();
});

test('an invitation keeps its profile, and takes the name from Google when it had none', async () => {
  const email = 'convidada@example.com';
  await invitePeople(db, actorOf(admin), [{ email, name: email }], 'manager');
  const person = await admit(db, testEnv(), { email, name: 'Convidada Silva' });
  expect(person).toMatchObject({ role: 'manager', name: 'Convidada Silva' });
  const again = await admit(db, testEnv(), { email, name: 'Outro Nome' });
  expect(again?.name).toBe('Convidada Silva');
});
