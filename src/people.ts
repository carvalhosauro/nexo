import { and, asc, eq, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from './audit';
import type { Db } from './db/client';
import { areas, decisions, people, sessions } from './db/schema';
import { parse } from './decisions/draft';
import { type Actor, assertRole, atLeast, DomainError, type Role } from './decisions/types';

export type Person = typeof people.$inferSelect;

const inviteSchema = z
  .array(
    z.object({
      email: z.string().trim().toLowerCase().pipe(z.email()),
      name: z.string().trim().min(1).max(200),
    }),
  )
  .max(1000);

export async function invitePeople(
  db: Db,
  actor: Actor,
  raw: { email: string; name: string }[],
  role: Role = 'member',
): Promise<{ created: number; existing: number }> {
  assertRole(actor, 'manager');
  // Otherwise a manager could invite an administrator and act through that account.
  if (atLeast(role, 'manager') && actor.role !== 'admin') {
    throw new DomainError('forbidden', 'Só administradores dão este perfil');
  }
  const rows = parse(inviteSchema, raw);
  if (rows.length === 0) return { created: 0, existing: 0 };
  return db.transaction(async (tx) => {
    const added = await tx
      .insert(people)
      .values(rows.map((row) => ({ ...row, role })))
      .onConflictDoNothing()
      .returning();
    for (const p of added) await audit(tx, actor, 'invite', ['person', p.id], { role });
    return { created: added.length, existing: rows.length - added.length };
  });
}

export function listPeople(db: Db, q?: string): Promise<Person[]> {
  const like = q?.trim()
    ? sql`dt_unaccent(lower(${people.name} || ' ' || ${people.email}))
        like '%' || dt_unaccent(lower(${q.trim().replace(/[\\%_]/g, '\\$&')})) || '%'`
    : undefined;
  return db.select().from(people).where(like).orderBy(asc(people.name));
}

/** The system must always have someone who can manage it. */
async function assertAnotherAdmin(tx: Db, personId: number): Promise<void> {
  const rows = await tx
    .select({ id: people.id })
    .from(people)
    .where(and(eq(people.role, 'admin'), eq(people.active, true), ne(people.id, personId)))
    .for('update');
  if (rows.length === 0)
    throw new DomainError('invalid', 'É preciso manter um administrador ativo');
}

export async function setPersonRole(
  db: Db,
  actor: Actor,
  personId: number,
  role: Role,
): Promise<void> {
  assertRole(actor, 'admin');
  await db.transaction(async (tx) => {
    if (role !== 'admin') await assertAnotherAdmin(tx, personId);
    await tx.update(people).set({ role }).where(eq(people.id, personId));
    await audit(tx, actor, 'role', ['person', personId], { role });
  });
}

export async function setPersonActive(
  db: Db,
  actor: Actor,
  personId: number,
  active: boolean,
): Promise<void> {
  assertRole(actor, 'admin');
  await db.transaction(async (tx) => {
    if (!active) {
      await assertAnotherAdmin(tx, personId);
      await tx
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(sessions.personId, personId), isNull(sessions.revokedAt)));
    }
    await tx.update(people).set({ active }).where(eq(people.id, personId));
    await audit(tx, actor, 'active', ['person', personId], { active });
  });
}

/** Who was added but never signed in. */
export async function neverSignedIn(db: Db): Promise<Set<number>> {
  const rows = await db
    .select({ id: people.id })
    .from(people)
    .where(sql`not exists (select 1 from ${sessions} where ${sessions.personId} = ${people.id})`);
  return new Set(rows.map((r) => r.id));
}

/** They have seen the first steps and do not need the reminder. */
export async function markWelcomed(db: Db, personId: number): Promise<void> {
  await db
    .update(people)
    .set({ welcomedAt: new Date() })
    .where(and(eq(people.id, personId), isNull(people.welcomedAt)));
}

/** The first steps already taken, read from what happened and never typed in. */
export type Steps = Record<'areas' | 'people' | 'agent' | 'record' | 'chat', boolean>;

export async function firstSteps(db: Db, person: Person): Promise<Steps> {
  const [row] = await db
    .select({
      areas: sql<boolean>`exists (select 1 from ${areas})`,
      people: sql<boolean>`exists (select 1 from people other where other.id <> ${person.id})`,
      agent: sql<boolean>`exists (select 1 from ${sessions}
        where ${sessions.personId} = ${person.id} and ${sessions.kind} = 'cli')`,
      record: sql<boolean>`exists (select 1 from ${decisions}
        where ${decisions.recordedBy} = ${person.id})`,
    })
    .from(people)
    .where(eq(people.id, person.id));
  if (!row) throw new DomainError('not_found', 'Pessoa inexistente');
  return { ...row, chat: person.chatUser !== null };
}
