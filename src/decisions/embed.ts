export interface Embedder {
  /** Stored next to each vector, so a model change recomputes everything. */
  model: string;
  embed(texts: string[], kind: 'query' | 'passage'): Promise<number[][]>;
}

const MODEL = 'Xenova/multilingual-e5-small';

/** Runs on this machine: no text leaves the server. The model loads on first use. */
export function localEmbedder(cacheDir: string): Embedder {
  let loading: Promise<(texts: string[]) => Promise<number[][]>> | undefined;
  const load = async () => {
    const { env, pipeline } = await import('@huggingface/transformers');
    env.cacheDir = cacheDir;
    const extract = await pipeline('feature-extraction', MODEL, { dtype: 'q8' });
    return async (texts: string[]) =>
      (await extract(texts, { pooling: 'mean', normalize: true })).tolist() as number[][];
  };
  return {
    model: `${MODEL}@q8`,
    async embed(texts, kind) {
      loading ??= load().catch((error: unknown) => {
        loading = undefined;
        throw error;
      });
      return (await loading)(texts.map((t) => `${kind}: ${t}`));
    },
  };
}
