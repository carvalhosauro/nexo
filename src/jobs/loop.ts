import type { ChatClient } from '../chat/client';
import type { Db } from '../db/client';
import type { Embedder } from '../decisions/embed';
import { refreshEmbeddings } from '../decisions/search';
import type { Env } from '../env';
import { cleanUp, sendDue } from './notify';

const EVERY_MS = 15_000;

/** Background work, one round after the other. A failed step waits for the next round. */
export function startLoop(deps: {
  db: Db;
  env: Env;
  chat: ChatClient | null;
  embedder: Embedder | null;
}): () => Promise<void> {
  const { db, env, chat, embedder } = deps;
  const step = async (name: string, run: () => Promise<unknown>) => {
    try {
      await run();
    } catch (error) {
      console.error(`${name} failed:`, (error as Error).message);
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let round = Promise.resolve();
  const tick = async () => {
    await step('notices', () => sendDue(db, chat, env, new Date()));
    if (embedder) await step('embeddings', () => refreshEmbeddings(db, embedder));
    await step('clean up', () => cleanUp(db));
    if (!stopped) timer = setTimeout(next, EVERY_MS);
  };
  const next = () => {
    round = tick();
  };
  next();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await round;
  };
}
