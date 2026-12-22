import { chatClient } from './chat/client';
import { connect, migrate } from './db/client';
import { localEmbedder } from './decisions/embed';
import { loadEnv } from './env';
import { createApp } from './http/app';
import { startLoop } from './jobs/loop';

const env = loadEnv(process.env);
const { db, close } = connect(env.databaseUrl);
await migrate(db);
const embedder = env.semanticSearch ? localEmbedder(env.modelCacheDir) : null;
const chat = env.chat ? chatClient(env.chat.serviceAccount) : null;
const app = createApp({ db, env, embedder });
const server = Bun.serve({ port: env.port, fetch: app.fetch });
console.log(`listening on ${server.port}, public address ${env.publicUrl}`);
const stopLoop = startLoop({ db, env, chat, embedder });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await server.stop();
    await stopLoop();
    await close();
    process.exit(0);
  });
}
