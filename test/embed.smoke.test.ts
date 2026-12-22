import { expect, test } from 'bun:test';
import { localEmbedder } from '../src/decisions/embed';

// Downloads about 130 MB on the first run, so it only runs when asked.
test.skipIf(!process.env.EMBED_SMOKE)(
  'the real model matches a question to a decision with other words',
  async () => {
    const embedder = localEmbedder(process.env.MODEL_CACHE_DIR ?? '.models');
    await embedder.load();
    const [q] = await embedder.embed(['por que desconto não soma com dinheiro de volta'], 'query');
    const [coupon, delivery] = await embedder.embed(
      ['Cupom não acumula com cashback', 'Prazo de entrega padrão'],
      'passage',
    );
    const score = (v: number[] = []) => v.reduce((s, x, i) => s + x * (q?.[i] ?? 0), 0);
    expect(q?.length).toBe(384);
    expect(score(coupon)).toBeGreaterThan(score(delivery));
  },
  120_000,
);
