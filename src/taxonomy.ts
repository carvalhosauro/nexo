import { and, asc, eq, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from './audit';
import type { Db } from './db/client';
import { areas, decisions, featureAliases, features } from './db/schema';
import { parse } from './decisions/draft';
import { type Actor, assertRole, DomainError } from './decisions/types';
import { listPeople } from './people';

export type FeatureRef = { id: number; name: string; area: string };

const nameSchema = z.string().trim().min(1).max(120);

export async function createAreas(db: Db, actor: Actor, raw: string[]): Promise<void> {
  assertRole(actor, 'manager');
  const names = parse(z.array(nameSchema).max(200), raw);
  if (names.length === 0) return;
  await db.transaction(async (tx) => {
    const added = await tx
      .insert(areas)
      .values(names.map((name) => ({ name })))
      .onConflictDoNothing()
      .returning();
    for (const a of added) await audit(tx, actor, 'create', ['area', a.id], { name: a.name });
  });
}

async function areaRow(tx: Db, id: number) {
  const [row] = await tx.select().from(areas).where(eq(areas.id, id)).for('update');
  if (!row) throw new DomainError('invalid', 'Área inexistente');
  return row;
}

export async function renameArea(db: Db, actor: Actor, id: number, raw: string): Promise<void> {
  assertRole(actor, 'manager');
  const name = parse(nameSchema, raw);
  await db.transaction(async (tx) => {
    const row = await areaRow(tx, id);
    if (row.name === name) return;
    const [taken] = await tx.select().from(areas).where(eq(areas.name, name));
    if (taken) throw new DomainError('invalid', 'Já existe uma área com esse nome');
    await tx.update(areas).set({ name }).where(eq(areas.id, id));
    await audit(tx, actor, 'rename', ['area', id], { from: row.name, to: name });
  });
}

/** Deletes an area that holds no feature. */
export async function removeArea(db: Db, actor: Actor, id: number): Promise<void> {
  assertRole(actor, 'manager');
  await db.transaction(async (tx) => {
    const row = await areaRow(tx, id);
    const [used] = await tx
      .select({ id: features.id })
      .from(features)
      .where(and(eq(features.areaId, id), isNull(features.mergedInto)))
      .limit(1);
    if (used) throw new DomainError('invalid', 'Só dá para apagar uma área sem features');
    // Features merged into another one follow it to its area.
    await tx.execute(sql`
      with recursive trail(id, next) as (
        select id, merged_into from features where area_id = ${id}
        union all
        select t.id, f.merged_into from features f join trail t on f.id = t.next
      )
      update features set area_id = kept.area_id
      from trail t join features kept on kept.id = t.next and kept.merged_into is null
      where features.id = t.id`);
    await tx.delete(areas).where(eq(areas.id, id));
    await audit(tx, actor, 'delete', ['area', id], { name: row.name });
  });
}

const norm = (value: unknown) => sql`dt_unaccent(lower(${value}))`;

/** Creates a feature, unless one with a similar name exists and nobody confirmed it is different. */
export async function createFeature(
  db: Db,
  actor: Actor,
  input: { areaId: number; name: string; confirmed: boolean },
): Promise<{ created: FeatureRef } | { similar: FeatureRef[] }> {
  assertRole(actor, 'member');
  const name = parse(nameSchema, input.name);
  return db.transaction(async (tx) => {
    const area = await areaRow(tx, input.areaId);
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
    await audit(tx, actor, 'create', ['feature', row.id], { name });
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

/** Changes the name or the area. The previous name still finds it. */
export async function updateFeature(
  db: Db,
  actor: Actor,
  id: number,
  change: { name: string; areaId: number },
): Promise<void> {
  assertRole(actor, 'manager');
  const name = parse(nameSchema, change.name);
  await db.transaction(async (tx) => {
    const area = await areaRow(tx, change.areaId);
    const row = await liveRow(tx, id);
    if (row.name === name && row.areaId === area.id) return;
    const [taken] = await tx
      .select({ id: features.id })
      .from(features)
      .where(
        and(
          eq(features.areaId, area.id),
          ne(features.id, id),
          isNull(features.mergedInto),
          sql`${norm(features.name)} = ${norm(name)}`,
        ),
      );
    if (taken) throw new DomainError('invalid', 'Já existe uma feature com esse nome nesta área');
    await tx.update(features).set({ name, areaId: area.id }).where(eq(features.id, id));
    if (row.name !== name) {
      const alias = { featureId: id, name: row.name };
      await tx.insert(featureAliases).values(alias).onConflictDoNothing();
    }
    const from = { name: row.name, areaId: row.areaId };
    await audit(tx, actor, 'update', ['feature', id], { from, to: { name, areaId: area.id } });
  });
}

export async function mergeFeatures(
  db: Db,
  actor: Actor,
  fromId: number,
  intoId: number,
): Promise<void> {
  assertRole(actor, 'manager');
  if (fromId === intoId) throw new DomainError('invalid', 'Escolha duas features diferentes');
  await db.transaction(async (tx) => {
    const from = await liveRow(tx, fromId);
    await liveRow(tx, intoId);
    await tx.update(decisions).set({ featureId: intoId }).where(eq(decisions.featureId, fromId));
    await tx.execute(sql`insert into feature_aliases (feature_id, name)
      select ${intoId}::int, name from feature_aliases where feature_id = ${fromId}
      union select ${intoId}::int, ${from.name}::text on conflict do nothing`);
    await tx.delete(featureAliases).where(eq(featureAliases.featureId, fromId));
    await tx
      .update(features)
      .set({ consultedOn: sql`greatest(${features.consultedOn}, ${from.consultedOn}::date)` })
      .where(eq(features.id, intoId));
    await tx.update(features).set({ mergedInto: intoId }).where(eq(features.id, fromId));
    await audit(tx, actor, 'merge', ['feature', fromId], { into: intoId });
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

/** Notes that an agent looked the feature up on that day. An unknown feature is ignored. */
export async function markConsulted(db: Db, featureId: number, day: string): Promise<void> {
  await db.execute(sql`
    with recursive target(id, next) as (
      select id, merged_into from features where id = ${featureId}
      union all
      select f.id, f.merged_into from features f join target on f.id = target.next
    )
    update features set consulted_on = ${day}::date
    where id = (select id from target where next is null)
      and (consulted_on is null or consulted_on < ${day}::date)`);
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
  const endCell = () => {
    row.push(cell.trim());
    cell = '';
  };
  const endRow = () => {
    endCell();
    if (row.some((c) => c !== '')) rows.push(row);
    row = [];
  };
  // A quoted stretch, where "" is a quote and separators are plain text, or a single character.
  for (const [token, quoted] of text.matchAll(/"([^"]*(?:""[^"]*)*)(?:"|$)|[^"]/g)) {
    if (quoted !== undefined) cell += quoted.replaceAll('""', '"');
    else if (token === separator) endCell();
    else if (token === '\n') endRow();
    else if (token !== '\r') cell += token;
  }
  endRow();
  return rows;
}
