import { and, eq, gt } from 'drizzle-orm';
import { audit } from '../audit';
import { hash, newToken } from '../auth/sessions';
import type { Db } from '../db/client';
import { chatLinks, people } from '../db/schema';
import { DomainError } from '../decisions/types';
import type { Person } from '../people';

const TTL_MS = 15 * 60_000;

/** Ties a Chat account to a person. They confirm on the web, where they are signed in. */
export async function startLink(
  db: Db,
  chat: { user: string; space: string; email: string },
): Promise<string> {
  const token = newToken();
  await db.insert(chatLinks).values({
    tokenHash: hash(token),
    chatUser: chat.user,
    chatSpace: chat.space,
    email: chat.email,
    expiresAt: new Date(Date.now() + TTL_MS),
  });
  return token;
}

const live = (token: string) =>
  and(eq(chatLinks.tokenHash, hash(token)), gt(chatLinks.expiresAt, new Date()));
const expired = () => new DomainError('invalid', 'Código expirado ou já usado');

export async function readLink(db: Db, token: string): Promise<{ email: string | null }> {
  const [row] = await db.select().from(chatLinks).where(live(token));
  if (!row) throw expired();
  return row;
}

export async function confirmLink(db: Db, token: string, person: Person): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(chatLinks).where(live(token)).for('update');
    if (!row) throw expired();
    // Otherwise someone could send their own link and answer as whoever confirmed it.
    if (row.email?.toLowerCase() !== person.email) {
      throw new DomainError('forbidden', 'Esta conta do Chat é de outra pessoa');
    }
    await tx.delete(chatLinks).where(eq(chatLinks.tokenHash, row.tokenHash));
    await tx
      .update(people)
      .set({ chatUser: null, chatSpace: null })
      .where(eq(people.chatUser, row.chatUser));
    await tx
      .update(people)
      .set({ chatUser: row.chatUser, chatSpace: row.chatSpace })
      .where(eq(people.id, person.id));
    const actor = { personId: person.id, role: person.role, via: 'web' as const };
    await audit(tx, actor, 'link_chat', ['person', person.id]);
  });
}
