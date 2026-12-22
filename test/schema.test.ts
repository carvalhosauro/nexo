import { beforeAll, expect, test } from 'bun:test';
import { eq, sql } from 'drizzle-orm';
import { audit } from '../src/audit';
import type { Db } from '../src/db/client';
import { auditLog, decisions, revisions } from '../src/db/schema';
import { actorOf, makeFeature, makePerson, testDb } from './support';

let db: Db;
beforeAll(async () => {
  db = await testDb();
}, 120_000);

async function insertRevision() {
  const person = await makePerson(db);
  const feature = await makeFeature(db);
  const [decision] = await db
    .insert(decisions)
    .values({ featureId: feature.id, status: 'open', recordedBy: person.id, recordedVia: 'web' })
    .returning();
  const [rev] = await db
    .insert(revisions)
    .values({
      decisionId: decision?.id ?? 0,
      n: 1,
      title: 'Comissão do parceiro',
      author: person.id,
      via: 'web',
    })
    .returning();
  if (!rev) throw new Error('no revision');
  return rev;
}

const failure = async (run: PromiseLike<unknown>): Promise<string> => {
  try {
    await run;
  } catch (e) {
    const cause = (e as Error).cause as Error | undefined;
    return `${(e as Error).message} ${cause?.message ?? ''}`;
  }
  return 'no error';
};

test('revision content cannot be updated', async () => {
  const rev = await insertRevision();
  expect(
    await failure(db.update(revisions).set({ choice: 'x' }).where(eq(revisions.id, rev.id))),
  ).toContain('append-only');
});

test('revisions cannot be deleted', async () => {
  const rev = await insertRevision();
  expect(await failure(db.delete(revisions).where(eq(revisions.id, rev.id)))).toContain(
    'append-only',
  );
});

test('embedding can be refreshed on an existing revision', async () => {
  const rev = await insertRevision();
  await db
    .update(revisions)
    .set({ embedding: Array(384).fill(0.1), embeddingModel: 'fake' })
    .where(eq(revisions.id, rev.id));
  const [after] = await db.select().from(revisions).where(eq(revisions.id, rev.id));
  expect(after?.embeddingModel).toBe('fake');
});

test('audit_log rejects update and delete', async () => {
  const person = await makePerson(db);
  await audit(db, actorOf(person), 'test', ['decision', 1], { a: 1 });
  expect(await failure(db.update(auditLog).set({ action: 'x' }))).toContain('append-only');
  expect(await failure(db.delete(auditLog))).toContain('append-only');
});

test('search column matches with and without accents', async () => {
  const rev = await insertRevision();
  const rows = await db.execute(
    sql`select id from revisions where search @@ dt_query('comissao') and id = ${rev.id}`,
  );
  expect(rows.length).toBe(1);
});
