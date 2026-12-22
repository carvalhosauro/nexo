import type { Db } from './db/client';
import { auditLog } from './db/schema';
import type { Actor } from './decisions/types';

export async function audit(
  db: Db,
  actor: Actor,
  action: string,
  [entity, entityId]: [entity: string, id: number],
  data?: object,
): Promise<void> {
  await db
    .insert(auditLog)
    .values({ personId: actor.personId, via: actor.via, action, entity, entityId, data });
}
