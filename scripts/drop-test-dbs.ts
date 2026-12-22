import { sql } from 'drizzle-orm';
import { connect } from '../src/db/client';

// Only databases created by test/support.ts, and only on the test server.
const { db, close } = connect(process.env.TEST_DATABASE_URL ?? '');
const rows = await db.execute<{ datname: string }>(
  sql`select datname from pg_database d where datname ~ '^t_[0-9]+_[0-9]+_[0-9]+$'
      and not exists (select 1 from pg_stat_activity a where a.datname = d.datname)`,
);
// Together, so the server writes to disk once and not once for each.
await Promise.all(
  rows.map(({ datname }) => db.execute(sql.raw(`drop database if exists ${datname}`))),
);
await close();
