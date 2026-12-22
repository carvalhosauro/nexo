import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from './audit';
import type { Db } from './db/client';
import { areas, decisions, featureAliases, features } from './db/schema';
import { parse } from './decisions/draft';
import { type Actor, DomainError } from './decisions/types';
import { assertAdmin, listPeople } from './people';

export type FeatureRef = { id: number; name: string; area: string };

const nameSchema = z.string().trim().min(1).max(120);

export async function createAreas(db: Db, actor: Actor, raw: string[]): Promise<void> {
  assertAdmin(actor);
  const names = parse(z.array(nameSchema).max(200), raw);
  if (names.length === 0) return;
  await db.transaction(async (tx) => {
    const added = await tx
      .insert(areas)
      .values(names.map((name) => ({ name })))
      .onConflictDoNothing()
      .returning();
    for (const a of added) await audit(tx, actor, 'create', 'area', a.id, { name: a.name });
  });
}

const norm = (value: unknown) => sql`dt_unaccent(lower(${value}))`;

/** Creates a feature, unless one with a similar name exists and nobody confirmed it is different. */
export async function createFeature(
  db: Db,
  actor: Actor,
  input: { areaId: number; name: string; confirmed: boolean },
): Promise<{ created: FeatureRef } | { similar: FeatureRef[] }> {
  const name = parse(nameSchema, input.name);
  return db.transaction(async (tx) => {
    const [area] = await tx.select().from(areas).where(eq(areas.id, input.areaId)).for('update');
    if (!area) throw new DomainError('invalid', 'Área inexistente');
    const near = await tx.execute<FeatureRef & { same: boolean }>(sql`
      select f.id, f.name, a.name as area,
        bool_or(${norm(sql`n.name`)} = ${norm(name)} and f.area_id = ${area.id}) as same
      from features f join areas a on a.id = f.area_id
      cross join lateral (
        select f.name union all select x.name from feature_aliases x where x.feature_id = f.id
      ) as n(name)
      where f.merged_into is null and similarity(${norm(sql`n.name`)}, ${norm(name)}) >= 0.4
      group by f.id, a.name
      order by max(similarity(${norm(sql`n.name`)}, ${norm(name)})) desc limit 5`);
    const refs = (rows: typeof near | FeatureRef[]) =>
      [...rows].map(({ id, name, area }) => ({ id, name, area }));
    const same = near.filter((f) => f.same);
    if (same.length) return { similar: refs(same) };
    if (near.length && !input.confirmed) return { similar: refs(near) };
    const [row] = await tx.insert(features).values({ areaId: area.id, name }).returning();
    if (!row) throw new Error('feature not inserted');
    await audit(tx, actor, 'create', 'feature', row.id, { name });
    return { created: { id: row.id, name, area: area.name } };
  });
}

async function liveRow(tx: Db, id: number) {
  const [row] = await tx
    .select()
    .from(features)
    .where(and(eq(features.id, id), isNull(features.mergedInto)))
    .for('update');
  if (!row) throw new DomainError('not_found', 'Feature não encontrada');
  return row;
}

export async function renameFeature(
  db: Db,
  actor: Actor,
  id: number,
  rawName: string,
): Promise<void> {
  const name = parse(nameSchema, rawName);
  await db.transaction(async (tx) => {
    const row = await liveRow(tx, id);
    if (row.name === name) return;
    await tx.update(features).set({ name }).where(eq(features.id, id));
    await tx.insert(featureAliases).values({ featureId: id, name: row.name }).onConflictDoNothing();
    await audit(tx, actor, 'rename', 'feature', id, { from: row.name, to: name });
  });
}

export async function mergeFeatures(
  db: Db,
  actor: Actor,
  fromId: number,
  intoId: number,
): Promise<void> {
  if (fromId === intoId) throw new DomainError('invalid', 'Escolha duas features diferentes');
  await db.transaction(async (tx) => {
    const from = await liveRow(tx, fromId);
    await liveRow(tx, intoId);
    await tx.update(decisions).set({ featureId: intoId }).where(eq(decisions.featureId, fromId));
    await tx.execute(sql`insert into feature_aliases (feature_id, name)
      select ${intoId}::int, name from feature_aliases where feature_id = ${fromId}
      union select ${intoId}::int, ${from.name}::text on conflict do nothing`);
    await tx.delete(featureAliases).where(eq(featureAliases.featureId, fromId));
    await tx.update(features).set({ mergedInto: intoId }).where(eq(features.id, fromId));
    await audit(tx, actor, 'merge', 'feature', fromId, { into: intoId });
  });
}

/** A feature by id. When it was merged, the one that took its place. */
export async function getFeature(db: Db, id: number): Promise<FeatureRef & { areaId: number }> {
  let next = id;
  for (;;) {
    const [row] = await db
      .select({ f: features, area: areas.name })
      .from(features)
      .innerJoin(areas, eq(areas.id, features.areaId))
      .where(eq(features.id, next));
    if (!row) throw new DomainError('not_found', 'Feature não encontrada');
    if (row.f.mergedInto === null) {
      return { id: row.f.id, name: row.f.name, area: row.area, areaId: row.f.areaId };
    }
    next = row.f.mergedInto;
  }
}

export type Context = {
  areas: { id: number; name: string }[];
  features: (FeatureRef & { areaId: number; aliases: string[] })[];
  people: { id: number; name: string; email: string }[];
};

/** What an agent or a form needs to fill in a decision. */
export async function listContext(db: Db): Promise<Context> {
  const [areaRows, featureRows, everyone] = await Promise.all([
    db.select().from(areas).orderBy(asc(areas.name)),
    db
      .select({
        id: features.id,
        name: features.name,
        areaId: features.areaId,
        area: areas.name,
        aliases: sql<string[]>`coalesce((select json_agg(x.name order by x.name)
          from feature_aliases x where x.feature_id = ${features.id}), '[]')`,
      })
      .from(features)
      .innerJoin(areas, eq(areas.id, features.areaId))
      .where(isNull(features.mergedInto))
      .orderBy(asc(areas.name), asc(features.name)),
    listPeople(db),
  ]);
  return {
    areas: areaRows,
    features: featureRows,
    people: everyone.filter((p) => p.active).map(({ id, name, email }) => ({ id, name, email })),
  };
}

/** Comma or semicolon (Excel in Portuguese), quotes, BOM. Blank lines are skipped. */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, '');
  const firstLine = (text.split(/\r?\n/, 1)[0] ?? '').replace(/"[^"]*"/g, '');
  const separator = firstLine.includes(';') ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endRow = () => {
    row.push(cell.trim());
    if (row.some((c) => c !== '')) rows.push(row);
    row = [];
    cell = '';
  };
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === separator) {
      row.push(cell.trim());
      cell = '';
    } else if (c === '\n') endRow();
    else if (c !== '\r') cell += c;
  }
  endRow();
  return rows;
}
