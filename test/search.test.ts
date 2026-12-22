import { beforeAll, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import type { Db } from '../src/db/client';
import { featureAliases, revisions } from '../src/db/schema';
import type { Embedder } from '../src/decisions/embed';
import { approve } from '../src/decisions/respond';
import { supersede } from '../src/decisions/retire';
import { findRelated, refreshEmbeddings, searchDecisions } from '../src/decisions/search';
import { createDecision } from '../src/decisions/write';
import { actorOf, draft, makeFeature, makePerson, testDb } from './support';

let db: Db;
let ana: Awaited<ReturnType<typeof makePerson>>;

beforeAll(async () => {
  db = await testDb();
  ana = await makePerson(db, { name: 'Ana' });
}, 120_000);

/** Two topics: money back and everything else. */
const fake: Embedder = {
  model: 'fake-1',
  embed: async (texts) =>
    texts.map((t) => {
      const v = Array<number>(384).fill(0);
      v[/cashback|dinheiro de volta/i.test(t) ? 0 : 1] = 1;
      return v;
    }),
};
const broken: Embedder = {
  model: 'fake-1',
  embed: () => Promise.reject(new Error('model missing')),
};

const plain = { rationale: null, options: [], premises: [], sources: [] };
async function make(title: string, over = {}, force = true) {
  const featureId = (await makeFeature(db)).id;
  const input = draft({
    featureId,
    title,
    choice: title,
    ...plain,
    approverIds: [ana.id],
    ...over,
  });
  const d = await createDecision(db, actorOf(ana), input);
  if (force) await approve(db, actorOf(ana), d.number, d.revisionId);
  return { ...d, featureId: input.featureId };
}
const numbers = (rows: { number: number }[]) => rows.map((r) => r.number);

test('accents do not matter, and aliases, names and numbers are found', async () => {
  const f = await makeFeature(db, { name: 'Repasse' });
  await db.insert(featureAliases).values({ featureId: f.id, name: 'Rateio' });
  const d = await make('Comissão paga na primeira fatura', { featureId: f.id });
  for (const q of ['comissao', 'comissões', 'rateio', 'repasse', `D-${d.number}`, `${d.number}`]) {
    expect([q, numbers(await searchDecisions(db, null, { q }))]).toEqual([
      q,
      expect.arrayContaining([d.number]),
    ]);
  }
});

test('odd input never fails', async () => {
  const d = await make('Relatório semanal');
  for (const q of [
    'cupom & (',
    "'; drop table people; --",
    '"',
    ':*',
    '\\',
    '<->',
    '99999999999',
  ]) {
    expect(Array.isArray(await searchDecisions(db, null, { q }))).toBe(true);
  }
  expect(numbers(await searchDecisions(db, null, { q: '  ' }))[0]).toBe(d.number);
});

test('live decisions come first and a replaced one points to the current', async () => {
  const a = await make('Estorno parcial de garçom');
  const b = await supersede(
    db,
    actorOf(ana),
    a.number,
    draft({
      featureId: a.featureId,
      title: 'Estorno total do garçom, sem estorno parcial',
      ...plain,
      approverIds: [ana.id],
    }),
  );
  await approve(db, actorOf(ana), b.number, b.revisionId);
  const found = await searchDecisions(db, null, { q: 'estorno parcial garçom' });
  expect(numbers(found)).toEqual([b.number, a.number]);
  expect(found[1]).toMatchObject({ status: 'superseded', currentNumber: b.number });
  expect(found[0]?.currentNumber).toBe(b.number);
});

test('filters combine', async () => {
  const x = await make('Taxa fixa de mesa');
  await make('Taxa fixa de balcão');
  const f = x.featureId;
  expect(numbers(await searchDecisions(db, null, { q: 'taxa fixa', featureId: f }))).toEqual([
    x.number,
  ]);
  expect(await searchDecisions(db, null, { featureId: f, status: ['open'] })).toEqual([]);
  expect(numbers(await searchDecisions(db, null, { featureId: f, personId: ana.id }))).toEqual([
    x.number,
  ]);
  expect(await searchDecisions(db, null, { featureId: f, personId: 99_999 })).toEqual([]);
});

test('meaning finds what words do not, and says so', async () => {
  const d = await make('Cashback nunca soma com cupom');
  await refreshEmbeddings(db, fake, 500);
  const found = await searchDecisions(db, fake, { q: 'dinheiro de volta' });
  expect(found.find((r) => r.number === d.number)?.match).toBe('meaning');
});

test('a broken model falls back to words', async () => {
  const d = await make('Gorjeta opcional');
  const found = await searchDecisions(db, broken, { q: 'gorjeta' });
  expect(numbers(found)).toEqual([d.number]);
  expect(found[0]?.match).toBe('text');
  expect(numbers(await findRelated(db, broken, { text: 'gorjeta obrigatória' }))).toContain(
    d.number,
  );
});

test('related brings the whole feature plus similar ones, only live, at most ten', async () => {
  const first = await make('Fila de impressão');
  for (let i = 0; i < 11; i += 1) await make(`Senha de painel ${i}`);
  const waiting = await make('Outro assunto qualquer', { featureId: first.featureId }, false);
  const open = await make('Ainda sem escolha', { featureId: first.featureId, choice: null }, false);
  const found = await findRelated(db, null, {
    text: 'Mostrar a senha no painel',
    featureId: first.featureId,
  });
  expect(found.length).toBe(10);
  expect(found.slice(0, 2).map((r) => [r.number, r.why])).toEqual([
    [first.number, 'same_feature'],
    [waiting.number, 'same_feature'],
  ]);
  expect(numbers(found)).not.toContain(open.number);
});

test('embeddings from another model are recomputed', async () => {
  const d = await make('Modelo antigo');
  await refreshEmbeddings(db, { ...fake, model: 'fake-0' }, 500);
  expect(await refreshEmbeddings(db, fake, 500)).toBeGreaterThan(0);
  expect(await refreshEmbeddings(db, fake, 500)).toBe(0);
  const [row] = await db.select().from(revisions).where(eq(revisions.id, d.revisionId));
  expect(row?.embeddingModel).toBe('fake-1');
});
