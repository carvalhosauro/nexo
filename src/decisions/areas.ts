import { asc, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { areas, decisions, features } from '../db/schema';

export type AreaSummary = { id: number; name: string; inForce: number };

/** Every area with how many of its decisions apply today. */
export function areaSummaries(db: Db): Promise<AreaSummary[]> {
  return db
    .select({
      id: areas.id,
      name: areas.name,
      inForce: sql<number>`count(${decisions.id}) filter (where ${decisions.status} = 'in_force')::int`,
    })
    .from(areas)
    .leftJoin(features, eq(features.areaId, areas.id))
    .leftJoin(decisions, eq(decisions.featureId, features.id))
    .groupBy(areas.id)
    .orderBy(asc(areas.name));
}
