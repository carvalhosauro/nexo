import { sql } from 'drizzle-orm';
import type { PgDatabase } from 'drizzle-orm/pg-core';
import type { PostgresJsQueryResultHKT } from 'drizzle-orm/postgres-js';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate as runMigrations } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import * as schema from './schema';

/** A client or a transaction: every use case accepts either. */
export type Db = PgDatabase<PostgresJsQueryResultHKT, typeof schema>;

export function connect(url: string): { db: Db; close: () => Promise<void> } {
  const client = postgres(url, { onnotice: () => {} });
  return { db: drizzle(client, { schema }), close: () => client.end({ timeout: 5 }) };
}

const MIGRATIONS = new URL('./migrations', import.meta.url).pathname;

export async function migrate(db: Db): Promise<void> {
  // Held on its own connection, so servers that start together take turns.
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(7235001)`);
    await runMigrations(db as Parameters<typeof runMigrations>[0], {
      migrationsFolder: MIGRATIONS,
    });
  });
}
