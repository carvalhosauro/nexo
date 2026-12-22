import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, isNull } from 'drizzle-orm';
import type { Db } from '../db/client';
import { people, sessions } from '../db/schema';
import type { Person } from '../people';

export type SessionKind = 'web' | 'cli';
export type Session = { person: Person; kind: SessionKind };

const DAYS: Record<SessionKind, number> = { web: 30, cli: 90 };

export const newToken = () => randomBytes(32).toString('base64url');
export const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export async function createSession(db: Db, personId: number, kind: SessionKind): Promise<string> {
  const token = newToken();
  const expiresAt = new Date(Date.now() + DAYS[kind] * 86_400_000);
  await db.insert(sessions).values({ tokenHash: hash(token), personId, kind, expiresAt });
  return token;
}

export async function readSession(db: Db, token: string): Promise<Session | null> {
  const [row] = await db
    .select({ person: people, kind: sessions.kind })
    .from(sessions)
    .innerJoin(people, eq(people.id, sessions.personId))
    .where(
      and(
        eq(sessions.tokenHash, hash(token)),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, new Date()),
        eq(people.active, true),
      ),
    );
  return row ?? null;
}

export async function endSession(db: Db, token: string): Promise<void> {
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.tokenHash, hash(token)), isNull(sessions.revokedAt)));
}
