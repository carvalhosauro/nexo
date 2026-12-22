import { eq, inArray, or, type SQL, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { areas, decisions, features, revisions } from '../db/schema';
import type { Status } from './types';

export type TimelineEntry = {
  number: number;
  title: string;
  choice: string | null;
  rationale: string | null;
  /** An administrator hid the reason, which is not the same as nobody writing it. */
  rationaleHidden: boolean;
  status: Status;
  /** YYYY-MM-DD: when it was decided, or recorded when nobody said. */
  date: string;
  precision: 'day' | 'month';
  dateIsRecorded: boolean;
  until: string | null;
  replacedBy: number | null;
  /** Only once the replacement was approved. */
  replaces: number | null;
  revokedWhy: string | null;
  featureId: number;
  feature: string;
  area: string;
};

const dayIn = (moment: unknown, timeZone: string) =>
  sql<string>`to_char(${moment} at time zone ${timeZone}::text, 'YYYY-MM-DD')`;

const loadRows = (db: Db, timeZone: string, where: SQL | undefined) =>
  db
    .select({
      number: decisions.id,
      title: revisions.title,
      choice: revisions.choice,
      rationale: revisions.rationale,
      rationaleHidden: sql<boolean>`${revisions.redactedFields} ? 'rationale'`,
      status: decisions.status,
      date: sql<string>`coalesce(${revisions.decidedOn}::text,
        ${dayIn(decisions.createdAt, timeZone)})`,
      precision: sql<'day' | 'month'>`coalesce(${revisions.decidedPrecision}, 'day')`,
      dateIsRecorded: sql<boolean>`${revisions.decidedOn} is null`,
      endedOn: sql<string | null>`${dayIn(decisions.endedAt, timeZone)}`,
      featureId: features.id,
      feature: features.name,
      area: areas.name,
    })
    .from(decisions)
    .innerJoin(revisions, eq(revisions.id, decisions.currentRevisionId))
    .innerJoin(features, eq(features.id, decisions.featureId))
    .innerJoin(areas, eq(areas.id, features.areaId))
    .where(where);

type End = { old: number; next: number | null; on: string | null; reason: string | null };

/** How these decisions ended or what they ended: approved replacements and revocations. */
const loadEnds = (db: Db, timeZone: string, numbers: number[]): Promise<End[]> =>
  db.execute<End>(sql`
    select t.decision_id as old, t.successor_id as next, t.reason,
      coalesce(v.decided_on::text, ${dayIn(sql`s.created_at`, timeZone)}) as on
    from retirements t
    left join decisions s on s.id = t.successor_id
    left join revisions v on v.id = s.current_revision_id
    where t.status = 'approved'
      and (t.successor_id is null or s.status in ('in_force', 'superseded', 'revoked'))
      and (${inArray(sql`t.decision_id`, numbers)} or ${inArray(sql`t.successor_id`, numbers)})`);

async function loadEntries(
  db: Db,
  timeZone: string,
  where: SQL | undefined,
): Promise<TimelineEntry[]> {
  const rows = await loadRows(db, timeZone, where);
  if (rows.length === 0) return [];
  const ends = await loadEnds(
    db,
    timeZone,
    rows.map((r) => r.number),
  );
  const endOf = new Map(ends.map((e) => [e.old, e]));
  const startOf = new Map(ends.map((e) => [e.next, e.old]));
  return rows
    .map(({ endedOn, ...row }) => {
      const end = endOf.get(row.number);
      const revoked = row.status === 'revoked';
      return {
        ...row,
        until: (revoked ? null : end?.on) ?? endedOn,
        replacedBy: end?.next ?? null,
        replaces: startOf.get(row.number) ?? null,
        revokedWhy: revoked ? (end?.reason ?? null) : null,
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.number - b.number);
}

export const featureTimeline = (db: Db, featureId: number, timeZone: string) =>
  loadEntries(db, timeZone, eq(decisions.featureId, featureId));

/** The feature's timeline, plus what this decision replaced or was replaced by elsewhere. */
export const decisionStory = (db: Db, featureId: number, number: number, timeZone: string) =>
  loadEntries(
    db,
    timeZone,
    or(
      eq(decisions.featureId, featureId),
      sql`${decisions.id} in (
        with recursive swaps as (
          select decision_id as old, successor_id as next from retirements
          where status = 'approved' and successor_id is not null
        ), linked(id) as (
          select ${number}::int
          union
          select case when swaps.old = linked.id then swaps.next else swaps.old end
          from linked join swaps on linked.id in (swaps.old, swaps.next)
        ) select id from linked)`,
    ),
  );

/** The decision, those it replaced and those that replaced it, in the order given. */
export function chainOf(entries: TimelineEntry[], number: number): TimelineEntry[] {
  const byNumber = new Map(entries.map((e) => [e.number, e]));
  const chain = new Set<number>();
  for (const side of ['replaces', 'replacedBy'] as const) {
    let at = byNumber.get(number);
    while (at) {
      chain.add(at.number);
      const next: number | null = at[side];
      at = next === null ? undefined : byNumber.get(next);
    }
  }
  return entries.filter((e) => chain.has(e.number));
}
