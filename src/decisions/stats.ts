import { eq, inArray, sql } from 'drizzle-orm';
import { dayOf, monthsBefore } from '../dates';
import type { Db } from '../db/client';
import { decisions, features, revisions } from '../db/schema';
import type { PersonRef, Status } from './types';

export type StatusCounts = Record<Status, number>;

export async function statusCounts(db: Db): Promise<StatusCounts> {
  const rows = await db
    .select({ status: decisions.status, count: sql<number>`count(*)::int` })
    .from(decisions)
    .groupBy(decisions.status);
  const none = { open: 0, awaiting: 0, contested: 0, in_force: 0, superseded: 0, revoked: 0 };
  return { ...none, ...Object.fromEntries(rows.map((r) => [r.status, r.count])) };
}

/** The day a decision was made, or recorded when nobody said. */
const decidedDay = (timeZone: string) => sql<string>`coalesce(${revisions.decidedOn}::text,
  to_char(${decisions.createdAt} at time zone ${timeZone}::text, 'YYYY-MM-DD'))`;

/** YYYY-MM, and how many decisions were made in it. */
export type MonthCount = { month: string; count: number };
type Place = { featureId: number; areaId: number };

/** How many decisions were made in each of the last twelve months, for any part of the product. */
export async function activityByMonth(
  db: Db,
  now: Date,
  timeZone: string,
): Promise<{ of: (belongs?: (place: Place) => boolean) => MonthCount[] }> {
  const first = `${dayOf(now, timeZone).slice(0, 7)}-01`;
  const months = Array.from({ length: 12 }, (_, i) => monthsBefore(first, 11 - i).slice(0, 7));
  const rows = await db.execute<Place & MonthCount>(sql`
    select found.feature_id as "featureId", f.area_id as "areaId", found.month,
      count(*)::int as count
    from (
      select ${decisions.featureId} as feature_id,
        left(${decidedDay(timeZone)}, 7) collate "C" as month
      from ${decisions} join ${revisions} on ${revisions.id} = ${decisions.currentRevisionId}
    ) found join ${features} f on f.id = found.feature_id
    where found.month >= ${months[0] ?? ''}
    group by 1, 2, 3`);
  return {
    of: (belongs = () => true) => {
      const mine = rows.filter(belongs);
      return months.map((month) => ({
        month,
        count: mine.reduce((sum, r) => sum + (r.month === month ? r.count : 0), 0),
      }));
    },
  };
}

export type CardDetails = {
  /** YYYY-MM-DD */
  date: string;
  precision: 'day' | 'month';
  /** YYYY-MM-DD: since when the present state asks something of someone. */
  since: string;
  /** Who approves it, then who has to know about it. */
  people: PersonRef[];
};

/** What a line in a list shows beside the decision itself. */
export async function cardDetails(
  db: Db,
  numbers: number[],
  timeZone: string,
): Promise<Map<number, CardDetails>> {
  if (numbers.length === 0) return new Map();
  const rows = await db
    .select({
      number: decisions.id,
      date: decidedDay(timeZone),
      precision: sql<'day' | 'month'>`coalesce(${revisions.decidedPrecision}, 'day')`,
      since: sql<string>`to_char(coalesce(
        (select r.created_at from revisions r where r.id = ${decisions.proposedRevisionId}),
        case when ${decisions.status} = 'in_force' then ${decisions.approvedAt} end,
        ${revisions.createdAt}) at time zone ${timeZone}::text, 'YYYY-MM-DD')`,
      people: sql<PersonRef[]>`coalesce((
        select json_agg(json_build_object('id', p.id, 'name', p.name) order by x.place, p.name)
        from (
          select person_id, min(place) as place from (
            select person_id, 1 as place from approvers where decision_id = ${decisions.id}
            union all
            select person_id, 2 from participants where decision_id = ${decisions.id}
          ) everyone group by person_id
        ) x join people p on p.id = x.person_id), '[]')`,
    })
    .from(decisions)
    .innerJoin(revisions, eq(revisions.id, decisions.currentRevisionId))
    .where(inArray(decisions.id, numbers));
  return new Map(rows.map(({ number, ...details }) => [number, details]));
}
