import { type SQL, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import type { Embedder } from './embed';
import { type DecisionSummary, summaries } from './lists';
import type { Status } from './types';

export type SearchInput = {
  q?: string;
  areaId?: number;
  featureId?: number;
  status?: Status[];
  personId?: number;
  limit?: number;
};
export type Match = 'text' | 'meaning';

const FROM = sql`decisions d join revisions r on r.id = d.current_revision_id
  join features f on f.id = d.feature_id join areas a on a.id = f.area_id`;

const list = (values: (string | number)[]) =>
  sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  );

function filters(input: SearchInput): SQL {
  const all: SQL[] = [sql`true`];
  if (input.areaId) all.push(sql`f.area_id = ${input.areaId}`);
  if (input.featureId) all.push(sql`f.id = ${input.featureId}`);
  if (input.status?.length) all.push(sql`d.status in (${list(input.status)})`);
  if (input.personId) {
    all.push(sql`(${input.personId} in (d.recorded_by, r.decided_by_person)
      or exists (select 1 from approvers x where x.decision_id = d.id and x.person_id = ${input.personId})
      or exists (select 1 from participants x where x.decision_id = d.id and x.person_id = ${input.personId}))`);
  }
  return sql.join(all, sql` and `);
}

const ids = async (db: Db, query: SQL) =>
  (await db.execute<{ id: number }>(query)).map((row) => row.id);

/** Any word counts, all words count more. */
async function byText(db: Db, q: string, where: SQL, limit: number): Promise<number[]> {
  const number = /^\s*(?:D-)?(\d{1,9})\s*$/i.exec(q)?.[1];
  return ids(
    db,
    sql`with q as (select dt_query(${q}) as every, dt_query_any(${q}) as some),
      names as (select x.id, dt_vector(string_agg(x.name, ' ')) as v from (
        select f.id, f.name from features f union all
        select feature_id, name from feature_aliases) x group by x.id)
      select d.id from ${FROM} join names n on n.id = f.id cross join q
      where ${where} and (r.search @@ q.some or n.v @@ q.some or d.id = ${Number(number ?? 0)})
      order by d.id = ${Number(number ?? 0)} desc, (r.search || n.v) @@ q.every desc,
        ts_rank(r.search || n.v, q.some) desc, d.id desc
      limit ${limit}`,
  );
}

/** Words answer alone when the model is slower than this. */
const MEANING_MS = 1500;

async function byMeaning(
  db: Db,
  embedder: Embedder | null,
  q: string,
  where: SQL,
  limit: number,
): Promise<number[]> {
  if (!embedder) return [];
  try {
    const late = Bun.sleep(MEANING_MS).then((): number[][] => {
      throw new Error('the model took too long');
    });
    const [vector] = await Promise.race([embedder.embed([q], 'query'), late]);
    if (!vector) return [];
    return await ids(
      db,
      sql`select d.id from ${FROM} where ${where} and r.embedding_model = ${embedder.model}
        order by r.embedding <=> ${JSON.stringify(vector)}::vector limit ${limit}`,
    );
  } catch (error) {
    // Words alone still answer, so a missing model must not take search down.
    console.error('semantic search unavailable:', (error as Error).message);
    return [];
  }
}

/** Reciprocal rank fusion. */
function fuse(...lists: number[][]): number[] {
  const score = new Map<number, number>();
  for (const l of lists) {
    l.forEach((id, i) => {
      score.set(id, (score.get(id) ?? 0) + 1 / (60 + i));
    });
  }
  return [...score].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

const isOver = (s: DecisionSummary) => s.status === 'superseded' || s.status === 'revoked';

export async function searchDecisions(
  db: Db,
  embedder: Embedder | null,
  input: SearchInput,
): Promise<(DecisionSummary & { match: Match })[]> {
  const limit = Math.min(input.limit ?? 30, 100);
  const where = filters(input);
  const q = input.q?.trim().slice(0, 500) ?? '';
  if (!q) {
    const recent = await ids(
      db,
      sql`select d.id from ${FROM} where ${where} order by d.id desc limit ${limit}`,
    );
    return (await summaries(db, recent)).map((s) => ({ ...s, match: 'text' }));
  }
  const [text, meaning] = await Promise.all([
    byText(db, q, where, limit),
    // The model scores everything as somewhat close, so only its best few are worth showing.
    byMeaning(db, embedder, q, where, 5),
  ]);
  const found = (await summaries(db, fuse(text, meaning).slice(0, limit))).map((s) => ({
    ...s,
    match: text.includes(s.number) ? ('text' as const) : ('meaning' as const),
  }));
  return [...found.filter((s) => !isOver(s)), ...found.filter(isOver)];
}

/** Live decisions that new work might contradict. The person's agent judges whether they do. */
export async function findRelated(
  db: Db,
  embedder: Embedder | null,
  input: { text: string; featureId?: number },
): Promise<(DecisionSummary & { why: Match | 'same_feature' })[]> {
  const live: SearchInput = { status: ['in_force', 'awaiting'] };
  const text = input.text.trim().slice(0, 2000);
  const none = Promise.resolve<number[]>([]);
  const [same, words, meaning] = await Promise.all([
    input.featureId
      ? ids(
          db,
          sql`select d.id from ${FROM} where ${filters({ ...live, featureId: input.featureId })}
            order by d.id`,
        )
      : none,
    text ? byText(db, text, filters(live), 10) : none,
    text ? byMeaning(db, embedder, text, filters(live), 10) : none,
  ]);
  const order = [...new Set([...same, ...fuse(words, meaning)])].slice(0, 10);
  return (await summaries(db, order)).map((s) => ({
    ...s,
    why: same.includes(s.number) ? 'same_feature' : words.includes(s.number) ? 'text' : 'meaning',
  }));
}

/** Computes missing or outdated vectors of current revisions. Returns how many it did. */
export async function refreshEmbeddings(db: Db, embedder: Embedder, batch = 16): Promise<number> {
  const rows = await db.execute<{ id: number; text: string }>(
    sql`select r.id, concat_ws('. ', a.name, f.name, r.title, r.choice, r.rationale) as text
      from ${FROM} where r.embedding_model is distinct from ${embedder.model}
      order by r.id limit ${batch}`,
  );
  if (rows.length === 0) return 0;
  const vectors = await embedder.embed(
    rows.map((r) => r.text),
    'passage',
  );
  for (const [i, row] of rows.entries()) {
    await db.execute(sql`update revisions set embedding = ${JSON.stringify(vectors[i])}::vector,
      embedding_model = ${embedder.model} where id = ${row.id}`);
  }
  return rows.length;
}
