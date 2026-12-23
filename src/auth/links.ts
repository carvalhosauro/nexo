import { and, eq, gt, isNull } from 'drizzle-orm';
import { audit } from '../audit';
import type { Db } from '../db/client';
import { entryLinks, people } from '../db/schema';
import { type Actor, assertRole, atLeast, DomainError } from '../decisions/types';
import type { Env } from '../env';
import { neverSignedIn, type Person } from '../people';
import { hash, newToken } from './sessions';

const unspent = () => and(isNull(entryLinks.usedAt), gt(entryLinks.expiresAt, new Date()));

// Sign-in for teams without Google: a link that works once, handed over by whoever invites.
const LINK_DAYS = 7;
/** Someone who is in opens it right away, on the device in their other hand. */
const DEVICE_MINUTES = 15;

/**
 * Whoever holds a link signs in as that person. A manager only lets newcomers in: a link for a
 * colleague who already answers for decisions would let the manager answer in their place.
 */
export const mayLink = (actor: Pick<Person, 'role'>, person: Person, entered: boolean): boolean =>
  person.active &&
  (actor.role === 'admin' ||
    (!entered && atLeast(actor.role, 'manager') && !atLeast(person.role, 'manager')));

async function store(
  tx: Db,
  env: Env,
  personId: number,
  minutes = LINK_DAYS * 24 * 60,
): Promise<string> {
  const token = newToken();
  const expiresAt = new Date(Date.now() + minutes * 60_000);
  // Only the newest link works.
  await tx
    .delete(entryLinks)
    .where(and(eq(entryLinks.personId, personId), isNull(entryLinks.usedAt)));
  await tx.insert(entryLinks).values({ tokenHash: hash(token), personId, expiresAt });
  return `${env.publicUrl}/enter/${token}`;
}

export async function createLink(db: Db, env: Env, actor: Actor, personId: number) {
  assertRole(actor, 'manager');
  if (env.signIn !== 'link') throw new DomainError('invalid', 'Este servidor não usa links');
  return db.transaction(async (tx) => {
    const [person] = await tx.select().from(people).where(eq(people.id, personId));
    if (!person) throw new DomainError('not_found', 'Pessoa inexistente');
    if (!mayLink(actor, person, !(await neverSignedIn(tx)).has(personId))) {
      throw new DomainError('forbidden', 'Você não pode criar um link para esta pessoa');
    }
    const url = await store(tx, env, personId);
    await audit(tx, actor, 'link', ['person', personId]);
    return { person, url };
  });
}

/** Another phone or computer of the same person. They are signed in already, so nobody is asked. */
export function deviceLink(db: Db, env: Env, actor: Actor): Promise<string> {
  return db.transaction(async (tx) => {
    const url = await store(tx, env, actor.personId, DEVICE_MINUTES);
    await audit(tx, actor, 'link', ['person', actor.personId]);
    return url;
  });
}

/** For whoever runs the server: the first administrator has nobody to ask. */
export async function operatorLink(db: Db, env: Env, address: string): Promise<string> {
  const email = address.trim().toLowerCase();
  if (env.adminEmails.includes(email)) {
    await db
      .insert(people)
      .values({ email, name: email, role: 'admin' })
      .onConflictDoUpdate({ target: people.email, set: { role: 'admin' } });
  }
  const [person] = await db.select().from(people).where(eq(people.email, email));
  if (!person?.active)
    throw new Error(
      `${email} is not an administrator of this server and was not invited. Next: check the spelling, or invite them in Administration → People`,
    );
  return store(db, env, person.id);
}

/** Whether setup should hand out a link: not to someone who is in, or who has one still to open. */
export async function needsFirstLink(db: Db, address: string): Promise<boolean> {
  const [person] = await db
    .select()
    .from(people)
    .where(eq(people.email, address.trim().toLowerCase()));
  if (!person) return true;
  const [pending] = await db
    .select()
    .from(entryLinks)
    .where(and(eq(entryLinks.personId, person.id), unspent()));
  return !pending && (await neverSignedIn(db)).has(person.id);
}

const usable = (token: string) => and(eq(entryLinks.tokenHash, hash(token)), unspent());
const spent = () =>
  new DomainError('invalid', 'Este link expirou ou já foi usado. Peça outro a quem enviou.');

/** Who a link is for. Reading does not spend it: chat apps open links to preview them. */
export async function readLink(db: Db, token: string): Promise<Person> {
  const [row] = await db
    .select({ person: people })
    .from(entryLinks)
    .innerJoin(people, eq(people.id, entryLinks.personId))
    .where(and(usable(token), eq(people.active, true)));
  if (!row) throw spent();
  return row.person;
}

/** Spends the link. The name is asked of whoever was invited by address only. */
export async function useLink(db: Db, token: string, name: string): Promise<Person> {
  return db.transaction(async (tx) => {
    const person = await readLink(tx, token);
    const [row] = await tx
      .update(entryLinks)
      .set({ usedAt: new Date() })
      .where(usable(token))
      .returning();
    if (!row) throw spent();
    const typed = name.trim().slice(0, 200);
    if (person.name !== person.email || !typed) return person;
    await tx.update(people).set({ name: typed }).where(eq(people.id, person.id));
    return { ...person, name: typed };
  });
}
