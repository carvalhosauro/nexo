import { and, eq, sql } from 'drizzle-orm';
import { audit } from '../audit';
import type { Db } from '../db/client';
import { decisionLinks, externalLinks } from '../db/schema';
import { linkSchema, parse } from './draft';
import { lock } from './records';
import { type Actor, assertRole, DomainError, type LinkKind } from './types';

export async function linkDecisions(
  db: Db,
  actor: Actor,
  from: number,
  to: number,
  kind: 'depends_on' | 'conflicts_with',
): Promise<void> {
  assertRole(actor, 'member');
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
    await audit(tx, actor, 'link', ['decision', from], { to, kind });
  });
}

/** Undoes a link made by mistake. */
export async function unlinkDecisions(
  db: Db,
  actor: Actor,
  from: number,
  to: number,
  kind: 'depends_on' | 'conflicts_with',
): Promise<void> {
  assertRole(actor, 'member');
  await db.transaction(async (tx) => {
    await lock(tx, from);
    const [a, b] = kind === 'conflicts_with' && from > to ? [to, from] : [from, to];
    await tx
      .delete(decisionLinks)
      .where(
        and(eq(decisionLinks.fromId, a), eq(decisionLinks.toId, b), eq(decisionLinks.kind, kind)),
      );
    await audit(tx, actor, 'unlink', ['decision', from], { to, kind });
  });
}

/** Attaches a pull request, card or document. */
export async function addLink(
  db: Db,
  actor: Actor,
  number: number,
  raw: { kind: LinkKind; url: string },
): Promise<void> {
  assertRole(actor, 'member');
  const link = parse(linkSchema, raw);
  await db.transaction(async (tx) => {
    await lock(tx, number);
    await tx
      .insert(externalLinks)
      .values({ decisionId: number, ...link })
      .onConflictDoNothing();
    await audit(tx, actor, 'attach', ['decision', number], link);
  });
}
