import { sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import type { DraftInput } from './draft';
import type { Status } from './types';

/** The part of a card's address that stays the same when its title changes or a comment is linked. */
export function canonicalCard(url: string): string {
  const { origin, hostname, pathname } = new URL(url);
  const [, space, id] = /^\/([^/]+)\/issue\/([^/]+)/.exec(pathname) ?? [];
  if (hostname === 'linear.app' && space && id) {
    return `${origin}/${space}/issue/${id.toUpperCase()}`;
  }
  return origin + pathname.replace(/\/+$/, '');
}

const cardsOf = ({ sources, links }: Pick<DraftInput, 'sources' | 'links'>): string[] =>
  [...sources, ...links].flatMap((s) => (s.kind === 'card' && s.url ? [s.url] : []));

type Found = { number: number; title: string; status: Status };

/** Decisions that already cite one of the draft's cards, as a source or as a link. */
export async function decisionsFromCards(
  db: Db,
  draft: Pick<DraftInput, 'sources' | 'links'>,
): Promise<Found[]> {
  const wanted = new Set(cardsOf(draft).map(canonicalCard));
  if (wanted.size === 0) return [];
  const rows = await db.execute<Found & { card: string }>(sql`
    select d.id as number, v.title, d.status, c.card
    from decisions d join revisions v on v.id = d.current_revision_id
    join lateral (
      select s ->> 'url' as card from jsonb_array_elements(v.sources) s
        where s ->> 'kind' = 'card' and s ->> 'url' is not null
      union
      select l.url from external_links l where l.decision_id = d.id and l.kind = 'card'
    ) c on true
    order by d.id`);
  const found = new Map<number, Found>();
  for (const { card, ...d } of rows) if (wanted.has(canonicalCard(card))) found.set(d.number, d);
  return [...found.values()];
}
