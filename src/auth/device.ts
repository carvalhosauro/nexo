import { randomInt } from 'node:crypto';
import { and, eq, gt, isNull, lt } from 'drizzle-orm';
import type { Db } from '../db/client';
import { deviceCodes } from '../db/schema';
import { DomainError } from '../decisions/types';
import { createSession, hash, newToken } from './sessions';

const TTL_SECONDS = 600;
// No vowels and no look-alikes, so codes are easy to read and never spell anything.
const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';

const expired = () => new DomainError('invalid', 'Código expirado ou já usado');

export async function startDevice(db: Db) {
  await db.delete(deviceCodes).where(lt(deviceCodes.expiresAt, new Date()));
  const deviceCode = newToken();
  const letters = Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
  const userCode = `${letters.slice(0, 4)}-${letters.slice(4)}`;
  const expiresAt = new Date(Date.now() + TTL_SECONDS * 1000);
  await db.insert(deviceCodes).values({ deviceHash: hash(deviceCode), userCode, expiresAt });
  return { deviceCode, userCode, expiresIn: TTL_SECONDS, interval: 3 };
}

export async function confirmDevice(db: Db, userCode: string, personId: number): Promise<void> {
  const rows = await db
    .update(deviceCodes)
    .set({ personId })
    .where(
      and(
        eq(deviceCodes.userCode, userCode.trim().toUpperCase()),
        isNull(deviceCodes.personId),
        gt(deviceCodes.expiresAt, new Date()),
      ),
    )
    .returning();
  if (rows.length === 0) throw expired();
}

export async function pollDevice(
  db: Db,
  deviceCode: string,
): Promise<{ token: string } | { pending: true }> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(deviceCodes)
      .where(
        and(eq(deviceCodes.deviceHash, hash(deviceCode)), gt(deviceCodes.expiresAt, new Date())),
      )
      .for('update');
    if (!row) throw expired();
    if (row.personId === null) return { pending: true };
    await tx.delete(deviceCodes).where(eq(deviceCodes.deviceHash, row.deviceHash));
    return { token: await createSession(tx, row.personId, 'cli') };
  });
}
