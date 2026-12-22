// Fictional data to look at the pages: DATABASE_URL=... bun scripts/seed-demo.ts
import { connect, migrate } from '../src/db/client';
import { areas, features, people } from '../src/db/schema';
import { linkDecisions } from '../src/decisions/links';
import { acknowledge, approve } from '../src/decisions/respond';
import { supersede } from '../src/decisions/retire';
import type { Actor } from '../src/decisions/types';
import { completeRationale, createDecision } from '../src/decisions/write';

const { db, close } = connect(process.env.DATABASE_URL ?? '');
await migrate(db);
if ((await db.select().from(people)).length > 0) throw new Error('this database already has data');

const names = ['Ana', 'Beto', 'Caio', 'Duda'];
const team = await db
  .insert(people)
  .values(names.map((name) => ({ name, email: `${name.toLowerCase()}@example.com` })))
  .returning();
const [ana, beto, caio, duda] = team.map((p) => p.id) as [number, number, number, number];
const as = (personId: number, via: Actor['via'] = 'web'): Actor => ({
  personId,
  role: 'member',
  via,
});
const [shop, hall] = await db
  .insert(areas)
  .values([{ name: 'Loja Online' }, { name: 'Salão' }])
  .returning();
const [coupon, tab] = await db
  .insert(features)
  .values([
    { areaId: shop?.id ?? 0, name: 'Cupom' },
    { areaId: hall?.id ?? 0, name: 'Comanda' },
  ])
  .returning();

const base = {
  featureId: coupon?.id ?? 0,
  rationale: null,
  before: null,
  options: [],
  premises: [],
  sources: [],
  decidedBy: null,
  decidedOn: null,
  approverIds: [ana],
  participantIds: [],
  squad: null,
  links: [],
};

const first = await createDecision(db, as(beto, 'agent'), {
  ...base,
  title: 'Cupom acumula com cashback',
  choice: 'O cliente pode usar os dois no mesmo pedido',
  rationale: 'Queríamos aumentar a recompra no lançamento',
  decidedOn: { date: '2025-11-01', precision: 'month' },
});
await approve(db, as(ana), first.number, first.revisionId);
const wallet = await createDecision(db, as(caio), {
  ...base,
  title: 'Cashback cai na carteira em 24 horas',
  choice: 'Crédito só depois que o pedido é entregue',
  approverIds: [caio],
});
await approve(db, as(caio), wallet.number, wallet.revisionId);
await linkDecisions(db, as(caio), wallet.number, first.number, 'depends_on');

const second = await supersede(db, as(beto, 'agent'), first.number, {
  ...base,
  title: 'Cupom não acumula com cashback',
  choice: 'Só um dos dois por pedido. O cliente escolhe no fechamento.',
  rationale: 'Margem negativa em pedidos pequenos',
  options: [
    { text: 'Acumular com teto', discarded: true, reason: 'Difícil de explicar ao lojista' },
  ],
  premises: ['Cashback médio de 8%'],
  sources: [
    {
      kind: 'meeting',
      url: 'https://example.com/ata-12-mar',
      excerpt: 'se somar os dois, a gente paga para vender',
    },
  ],
  decidedBy: { personId: ana },
  decidedOn: { date: '2026-03-12', precision: 'day' },
  participantIds: [beto, caio, duda],
  squad: 'Loja',
  links: [{ kind: 'pr', url: 'https://example.com/pr/812' }],
});
await approve(db, as(ana), second.number, second.revisionId);
await acknowledge(db, as(beto), second.number, second.revisionId);
await acknowledge(db, as(caio), second.number, second.revisionId);
await completeRationale(
  db,
  as(duda),
  wallet.number,
  'Evita estorno quando o pedido é cancelado',
  wallet.revisionId,
);

await createDecision(db, as(duda), {
  ...base,
  featureId: tab?.id ?? 0,
  title: 'Comanda sem consumo some do painel',
  choice: 'Depois de 12 horas sem lançamento, a comanda é arquivada',
  approverIds: [ana, beto],
  participantIds: [caio],
});
await createDecision(db, as(duda), {
  ...base,
  featureId: tab?.id ?? 0,
  title: 'Quem pode reabrir uma comanda fechada?',
  choice: null,
  options: [
    { text: 'Só o gerente', discarded: false, reason: null },
    { text: 'Qualquer garçom, com registro', discarded: false, reason: null },
  ],
  approverIds: [ana],
});
await close();
console.log('ready');
