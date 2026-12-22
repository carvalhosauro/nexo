import { and, asc, eq, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from './audit';
import type { Db } from './db/client';
import { people, sessions } from './db/schema';
import { parse } from './decisions/draft';
import { type Actor, DomainError, type Role } from './decisions/types';

export type Person = typeof people.$inferSelect;

export function assertAdmin(actor: Actor): void {
  if (actor.role !== 'admin') throw new DomainError('forbidden', 'Só administradores');
}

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
): Promise<{ created: number; existing: number }> {
  assertAdmin(actor);
  const rows = parse(inviteSchema, raw);
  if (rows.length === 0) return { created: 0, existing: 0 };
  return db.transaction(async (tx) => {
    const added = await tx.insert(people).values(rows).onConflictDoNothing().returning();
    for (const p of added) await audit(tx, actor, 'invite', ['person', p.id]);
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
  assertAdmin(actor);
  await db.transaction(async (tx) => {
    if (role === 'member') await assertAnotherAdmin(tx, personId);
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
  assertAdmin(actor);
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
