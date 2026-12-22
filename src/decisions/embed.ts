export interface Embedder {
  /** Stored next to each vector, so a model change recomputes everything. */
  model: string;
  embed(texts: string[], kind: 'query' | 'passage'): Promise<number[][]>;
}

const MODEL = 'Xenova/multilingual-e5-small';

type Extract = (texts: string[]) => Promise<number[][]>;

async function loadModel(cacheDir: string): Promise<Extract> {
  const { env, pipeline } = await import('@huggingface/transformers');
  env.cacheDir = cacheDir;
  const extract = await pipeline('feature-extraction', MODEL, { dtype: 'q8' });
  return async (texts) =>
    (await extract(texts, { pooling: 'mean', normalize: true })).tolist() as number[][];
}

const RETRY_MS = 5 * 60_000;

/**
 * Runs on this machine: no text leaves the server. Until the model is loaded, `embed` refuses at
 * once and loads it in the background, so nobody waits for a download.
 */
export function localEmbedder(
  cacheDir: string,
  loader: (cacheDir: string) => Promise<Extract> = loadModel,
): Embedder & { load(): Promise<void> } {
  let extract: Extract | undefined;
  let loading: Promise<void> | undefined;
  let retryAt = 0;
  const load = () => {
    loading ??= loader(cacheDir)
      .then((ready) => {
        extract = ready;
      })
      .catch((error: unknown) => {
        console.error('embedding model not loaded:', (error as Error).message);
        retryAt = Date.now() + RETRY_MS;
        loading = undefined;
      });
    return loading;
  };
  return {
    model: `${MODEL}@q8`,
    load,
    async embed(texts, kind) {
      if (!extract) {
        if (Date.now() >= retryAt) void load();
        throw new Error('the model is not loaded yet');
      }
      return extract(texts.map((t) => `${kind}: ${t}`));
    },
  };
}
