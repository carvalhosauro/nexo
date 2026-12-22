import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { sql } from 'drizzle-orm';
import { connect, type Db, migrate } from '../src/db/client';
import { areas, features, people } from '../src/db/schema';
import type { DraftInput } from '../src/decisions/draft';
import { type Actor, DomainError, type Role, type Via } from '../src/decisions/types';

let container: ReturnType<PostgreSqlContainer['start']> | undefined;
let counter = 0;

async function serverUrl(): Promise<string> {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  // One process runs every file and each keeps its connections, so the default of 100 is too few.
  // The data is thrown away: no need to wait for the disk.
  container ??= new PostgreSqlContainer('pgvector/pgvector:pg17')
    .withCommand(['postgres', '-c', 'max_connections=500', '-c', 'fsync=off'])
    .start();
  return (await container).getConnectionUri();
}

/** The address of a new, empty database. */
export async function emptyDb(): Promise<string> {
  const base = await serverUrl();
  counter += 1;
  const name = `t_${process.pid}_${Date.now()}_${counter}`;
  const admin = connect(base);
  await admin.db.execute(sql.raw(`create database ${name}`));
  await admin.close();
  const url = new URL(base);
  url.pathname = `/${name}`;
  return url.toString();
}

/** A migrated database of its own for one test file. */
export async function testDb(): Promise<Db> {
  // Not closed: afterAll inside beforeAll would fire too early, and they end with the process.
  const { db } = connect(await emptyDb());
  await migrate(db);
  return db;
}

let seq = 0;

export async function makePerson(db: Db, over: Partial<typeof people.$inferInsert> = {}) {
  seq += 1;
  const [row] = await db
    .insert(people)
    .values({ email: `p${seq}@example.com`, name: `Pessoa ${seq}`, ...over })
    .returning();
  if (!row) throw new Error('no person');
  return row;
}

export async function makeFeature(db: Db, over: { name?: string; area?: string } = {}) {
  seq += 1;
  const areaName = over.area ?? `Área ${seq}`;
  await db.insert(areas).values({ name: areaName }).onConflictDoNothing();
  const [area] = await db.select().from(areas).where(sql`${areas.name} = ${areaName}`);
  if (!area) throw new Error('no area');
  const [row] = await db
    .insert(features)
    .values({ areaId: area.id, name: over.name ?? `Feature ${seq}` })
    .returning();
  if (!row) throw new Error('no feature');
  return row;
}

export const actorOf = (p: { id: number; role: Role }, via: Via = 'web'): Actor => ({
  personId: p.id,
  role: p.role,
  via,
});

export const draft = (over: Partial<DraftInput> & { featureId: number }): DraftInput => ({
  title: 'Cupom não acumula com cashback',
  choice: 'Só um dos dois por pedido',
  rationale: 'Margem negativa em pedidos pequenos',
  before: null,
  options: [{ text: 'Acumular com teto', discarded: true, reason: 'Difícil de explicar' }],
  premises: ['Cashback médio de 8%'],
  sources: [{ kind: 'meeting', url: null, excerpt: 'se somar os dois, a gente paga para vender' }],
  decidedBy: null,
  decidedOn: { date: '2026-03-12', precision: 'day' },
  approverIds: [],
  participantIds: [],
  squad: null,
  links: [],
  ...over,
});

export async function errorCode(run: PromiseLike<unknown>): Promise<string> {
  try {
    await run;
  } catch (e) {
    return e instanceof DomainError ? e.code : `unexpected: ${(e as Error).message}`;
  }
  return 'no error';
}
