import { afterAll, expect, test } from 'bun:test';
import { cp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate as runMigrations } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { connect, migrate } from '../src/db/client';
import { emptyDb } from './support';
import { removeTempDirs, tempDir } from './temp-dir';

afterAll(removeTempDirs);

const FOLDER = 'src/db/migrations';
/** Already applied somewhere. Changing one breaks every server that updates: add a new one. */
const RELEASED: Record<string, { when: number; hash: string }> = {
  '0000_functions': {
    when: 1797963767588,
    hash: '0233dee4d688a71db44c41f69bba87abaf977a6f107b49d676f2cfba04003fdd',
  },
  '0001_tables': {
    when: 1797965518336,
    hash: '54f4b29cb30c68666d247bf1563ed5cf06f51f5d998c90f85558bff6e0bd515f',
  },
  '0002_append_only': {
    when: 1797965518719,
    hash: '41c6fee95eb9da6ddc0f4f62926246ea9a34f638b2d0bba54da41c6ab6ef4d97',
  },
};

type Journal = { entries: { tag: string; when: number }[] };
const journal = async (): Promise<Journal> =>
  JSON.parse(await readFile(`${FOLDER}/meta/_journal.json`, 'utf8'));

test('released migrations never change', async () => {
  const { entries } = await journal();
  for (const [tag, { when, hash }] of Object.entries(RELEASED)) {
    const text = await readFile(`${FOLDER}/${tag}.sql`, 'utf8');
    expect([tag, entries.find((e) => e.tag === tag)?.when]).toEqual([tag, when]);
    expect([tag, new Bun.CryptoHasher('sha256').update(text).digest('hex')]).toEqual([tag, hash]);
  }
});

test('a server with data from the first version updates and keeps it', async () => {
  const first = await tempDir();
  await cp(FOLDER, first, { recursive: true });
  const all = await journal();
  const entries = all.entries.filter((e) => e.tag in RELEASED);
  await writeFile(join(first, 'meta/_journal.json'), JSON.stringify({ ...all, entries }));

  const url = await emptyDb();
  const client = postgres(url, { onnotice: () => {} });
  await runMigrations(drizzle(client), { migrationsFolder: first });
  await client`insert into areas (name) values ('Loja')`;
  await client.end();

  const { db, close } = connect(url);
  await migrate(db);
  const [row] = await db.execute(sql`select name from areas`);
  expect(row).toEqual({ name: 'Loja' });
  await db.execute(sql`select consulted_on from features`);
  await close();
});
