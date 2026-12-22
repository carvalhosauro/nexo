import { connect, migrate } from './db/client';
import { localEmbedder } from './decisions/embed';
import { loadEnv } from './env';
import { createApp } from './http/app';

const env = loadEnv(process.env);
const { db } = connect(env.databaseUrl);
await migrate(db);
const embedder = env.semanticSearch ? localEmbedder(env.modelCacheDir) : null;
const app = createApp({ db, env, embedder });
const server = Bun.serve({ port: env.port, fetch: app.fetch });
console.log(`listening on ${server.port}, public address ${env.publicUrl}`);
