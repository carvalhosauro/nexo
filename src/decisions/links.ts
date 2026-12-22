import { sql } from 'drizzle-orm';
import { audit } from '../audit';
import type { Db } from '../db/client';
import { decisionLinks } from '../db/schema';
import { type Actor, DomainError } from './types';
import { lock } from './write';

export async function linkDecisions(
  db: Db,
  actor: Actor,
  from: number,
  to: number,
  kind: 'depends_on' | 'conflicts_with',
): Promise<void> {
  if (from === to) throw new DomainError('invalid', 'Uma decisão não se liga a ela mesma');
  await db.transaction(async (tx) => {
    await lock(tx, from);
    await lock(tx, to);
    if (kind === 'depends_on') {
      const [cycle] = await tx.execute(sql`
        with recursive reach(id) as (
          select ${to}::int
          union
          select l.to_id from decision_links l join reach r on l.from_id = r.id
          where l.kind = 'depends_on'
        ) select 1 from reach where id = ${from}`);
      if (cycle) throw new DomainError('invalid', 'Essa ligação criaria um ciclo');
    }
    // A conflict has no direction, so it is stored one way only.
    const [a, b] = kind === 'conflicts_with' && from > to ? [to, from] : [from, to];
    await tx.insert(decisionLinks).values({ fromId: a, toId: b, kind }).onConflictDoNothing();
    await audit(tx, actor, 'link', 'decision', from, { to, kind });
  });
}
