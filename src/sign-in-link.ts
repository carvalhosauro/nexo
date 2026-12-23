// Prints a link that signs someone in: bun run src/sign-in-link.ts ana@example.com
// With --first it prints nothing when they are in already, or have a link still to open.
import { needsFirstLink, operatorLink } from './auth/links';
import { connect, migrate } from './db/client';
import { loadEnv } from './env';

const env = loadEnv(process.env);
const [email, first] = process.argv.slice(2);
if (!email || env.signIn !== 'link') {
  console.error(
    email ? 'This server signs people in with Google.' : 'Usage: sign-in-link.ts <e-mail>',
  );
  process.exit(1);
}
const { db, close } = connect(env.databaseUrl);
try {
  await migrate(db);
  if (first !== '--first' || (await needsFirstLink(db, email))) {
    process.stdout.write(`${await operatorLink(db, env, email)}\n`);
  }
} catch (error) {
  console.error(`fail  ${(error as Error).message}`);
  process.exitCode = 1;
}
await close();
