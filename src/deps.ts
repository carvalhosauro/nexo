import type { Db } from './db/client';
import type { Embedder } from './decisions/embed';
import type { Env } from './env';

export type Deps = {
  db: Db;
  env: Env;
  embedder: Embedder | null;
  fetch?: typeof fetch;
};
