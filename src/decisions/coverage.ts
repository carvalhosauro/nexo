import { asc, eq, isNull, sql } from 'drizzle-orm';
import { addBusinessDays, dayOf, monthsBefore } from '../dates';
import type { Db } from '../db/client';
import { areas, decisions, features, revisions } from '../db/schema';
import type { Status } from './types';

export type Health = 'disputed' | 'incomplete' | 'recorded' | 'empty';

/** What a feature may lack, most serious first. 'waiting' is a late answer, 'asked' one on time. */
const GAPS = ['contested', 'conflict', 'waiting', 'no_rationale', 'open', 'asked'] as const;

export type Gap = {
  kind: (typeof GAPS)[number];
  number: number;
  title: string;
  /** Who still has to answer. Only for 'waiting' and 'asked'. */
  pending: string[];
};

export type FeatureCoverage = {
  id: number;
  name: string;
  areaId: number;
  area: string;
  /** Every decision, replaced ones included. */
  decisions: number;
  inForce: number;
  health: Health;
  /** YYYY-MM-DD */
  lastDecision: string | null;
  gaps: Gap[];
  /** 'unrecorded': agents look it up, but nothing new was decided. 'idle': only quiet. */
  activity: 'unrecorded' | 'idle' | null;
};

/** An answer that takes longer than this many working days is late. */
const LATE_AFTER = 5;
/** Months without a decision before a feature counts as quiet. */
const QUIET_AFTER = 6;
/** Days during which a lookup by an agent counts as recent. */
const IN_USE_FOR = 30;

type Row = {
  number: number;
  featureId: number;
  status: Status;
  title: string;
  /** Missing, and nobody has suggested one yet. A hidden reason is not missing. */
  noRationale: boolean;
  decidedOn: string | null;
  createdAt: Date;
  endedAt: Date | null;
};

const loadDecisions = (db: Db): Promise<Row[]> =>
  db
    .select({
      number: decisions.id,
      featureId: decisions.featureId,
      status: decisions.status,
      title: revisions.title,
      noRationale: sql<boolean>`${revisions.rationale} is null
        and ${decisions.proposedRevisionId} is null
        and not ${revisions.redactedFields} ? 'rationale'`,
      decidedOn: revisions.decidedOn,
      createdAt: decisions.createdAt,
      endedAt: decisions.endedAt,
    })
    .from(decisions)
    .innerJoin(revisions, eq(revisions.id, decisions.currentRevisionId))
    .orderBy(asc(decisions.id));

/** Decisions in force that conflict with another one in force. */
async function loadConflicts(db: Db): Promise<Set<number>> {
  const rows = await db.execute<{ a: number; b: number }>(sql`
    select l.from_id as a, l.to_id as b from decision_links l
    join decisions x on x.id = l.from_id and x.status = 'in_force'
    join decisions y on y.id = l.to_id and y.status = 'in_force'
    where l.kind = 'conflicts_with'`);
  return new Set(rows.flatMap((r) => [r.a, r.b]));
}

type Request = { number: number; since: number; pending: string[] };

/** Everything that waits for an answer: approvals, suggested reasons and requests to revoke. */
async function loadRequests(db: Db): Promise<Request[]> {
  return db.execute<Request>(sql`
    with asked as (
      select d.id as number, v.created_at as since, array(
        select a.person_id from approvers a where a.decision_id = d.id
          and not exists (select 1 from responses r where r.revision_id = v.id
            and r.person_id = a.person_id and r.kind = 'approve')
        union
        select a.person_id from retirements t join approvers a on a.decision_id = t.decision_id
          where t.successor_id = d.id and t.status = 'pending'
            and not exists (select 1 from approvers own
              where own.decision_id = d.id and own.person_id = a.person_id)
      ) as people
      from decisions d join revisions v on v.id = coalesce(d.proposed_revision_id,
        case when d.status = 'awaiting' then d.current_revision_id end)
      union all
      select t.decision_id, t.created_at,
        array(select a.person_id from approvers a where a.decision_id = t.decision_id)
      from retirements t where t.kind = 'revoke' and t.status = 'pending'
    )
    select number, extract(epoch from since)::float8 * 1000 as since, coalesce((
      select json_agg(p.name order by p.name) from people p where p.id = any(asked.people)
    ), '[]') as pending
    from asked order by since`);
}

type Facts = { conflicts: Set<number>; late: Map<number, string[]>; asked: Map<number, string[]> };

function gapsOf(d: Row, { conflicts, late, asked }: Facts): Gap[] {
  const found: Record<Gap['kind'], boolean> = {
    contested: d.status === 'contested',
    conflict: conflicts.has(d.number),
    waiting: late.has(d.number),
    no_rationale: d.status === 'in_force' && d.noRationale,
    open: d.status === 'open',
    asked: d.status === 'awaiting' && !late.has(d.number),
  };
  const who = { waiting: late, asked } as Partial<Record<Gap['kind'], Map<number, string[]>>>;
  return GAPS.filter((kind) => found[kind]).map((kind) => ({
    kind,
    number: d.number,
    title: d.title,
    pending: who[kind]?.get(d.number) ?? [],
  }));
}

function healthOf(rows: Row[], gaps: Gap[]): Health {
  if (gaps.some((g) => g.kind === 'contested' || g.kind === 'conflict')) return 'disputed';
  if (gaps.some((g) => g.kind !== 'asked')) return 'incomplete';
  if (rows.some((d) => d.status === 'in_force')) return 'recorded';
  return rows.some((d) => d.status === 'awaiting') ? 'incomplete' : 'empty';
}

const APPROVED: Status[] = ['in_force', 'superseded', 'revoked'];

/** The days on which something was settled: the choice itself and, later, its revocation. */
function settledOn(d: Row, timeZone: string): string[] {
  if (!APPROVED.includes(d.status)) return [];
  const decided = d.decidedOn ?? dayOf(d.createdAt, timeZone);
  return d.status === 'revoked' && d.endedAt ? [decided, dayOf(d.endedAt, timeZone)] : [decided];
}

const PENDING: Status[] = ['open', 'awaiting', 'contested'];

function activityOf(
  rows: Row[],
  last: string | null,
  consultedOn: string | null,
  now: Date,
  timeZone: string,
): FeatureCoverage['activity'] {
  const quietSince = monthsBefore(dayOf(now, timeZone), QUIET_AFTER);
  const recorded = (d: Row) => dayOf(d.createdAt, timeZone);
  // Something new is already on its way, even if nobody approved it yet.
  if (rows.some((d) => PENDING.includes(d.status) && recorded(d) >= quietSince)) return null;
  if (last && last >= quietSince) return null;
  const recently = dayOf(new Date(now.getTime() - IN_USE_FOR * 86_400_000), timeZone);
  // A lookup made while recording, as in an import, is not use without decisions.
  const usedSince = consultedOn && rows.every((d) => recorded(d) < consultedOn);
  if (usedSince && consultedOn >= recently) return 'unrecorded';
  return last ? 'idle' : null;
}

/** How well each feature is covered, by area and name. Merged features are left out. */
export async function coverage(db: Db, now: Date, timeZone: string): Promise<FeatureCoverage[]> {
  const [list, rows, conflicts, requests] = await Promise.all([
    db
      .select({
        id: features.id,
        name: features.name,
        areaId: areas.id,
        area: areas.name,
        consultedOn: features.consultedOn,
      })
      .from(features)
      .innerJoin(areas, eq(areas.id, features.areaId))
      .where(isNull(features.mergedInto))
      .orderBy(asc(areas.name), asc(features.name)),
    loadDecisions(db),
    loadConflicts(db),
    loadRequests(db),
  ]);
  const isLate = (r: Request) => addBusinessDays(new Date(r.since), LATE_AFTER, timeZone) < now;
  const asked = new Map(requests.map((r) => [r.number, r.pending]));
  const late = new Map(requests.filter(isLate).map((r) => [r.number, r.pending]));
  return list.map(({ consultedOn, ...f }) => {
    const own = rows.filter((d) => d.featureId === f.id);
    const gaps = own
      .flatMap((d) => gapsOf(d, { conflicts, late, asked }))
      .sort((a, b) => GAPS.indexOf(a.kind) - GAPS.indexOf(b.kind));
    const lastDecision =
      own
        .flatMap((d) => settledOn(d, timeZone))
        .sort()
        .at(-1) ?? null;
    return {
      ...f,
      decisions: own.length,
      inForce: own.filter((d) => d.status === 'in_force').length,
      health: healthOf(own, gaps),
      lastDecision,
      gaps,
      activity: activityOf(own, lastDecision, consultedOn, now, timeZone),
    };
  });
}

/** The most recent last decision among these features. The dates sort as text. */
export const newest = (features: FeatureCoverage[]): string | null =>
  features
    .flatMap((f) => f.lastDecision ?? [])
    .sort()
    .at(-1) ?? null;

export type FeatureLink = { from: number; to: number; kind: 'depends_on' | 'conflicts_with' };

/** Features joined by their decisions, each pair once. Decisions that ended join nothing. */
export async function featureLinks(db: Db): Promise<FeatureLink[]> {
  return db.execute<FeatureLink>(sql`
    select distinct l.kind,
      case when l.kind = 'depends_on' then x.feature_id
        else least(x.feature_id, y.feature_id) end as "from",
      case when l.kind = 'depends_on' then y.feature_id
        else greatest(x.feature_id, y.feature_id) end as "to"
    from decision_links l
    join decisions x on x.id = l.from_id and x.status not in ('superseded', 'revoked')
    join decisions y on y.id = l.to_id and y.status not in ('superseded', 'revoked')
    where x.feature_id <> y.feature_id
    order by "from", "to", l.kind`);
}

export type Todo =
  | { kind: 'unrecorded' | 'empty'; feature: FeatureCoverage }
  | { kind: Gap['kind']; feature: FeatureCoverage; gap: Gap };

const ORDER: Todo['kind'][] = ['unrecorded', ...GAPS, 'empty'];

/** Everything missing, most urgent first. */
export function todos(features: FeatureCoverage[]): Todo[] {
  return features
    .flatMap((feature): Todo[] => {
      const gaps = feature.gaps.map((gap) => ({ kind: gap.kind, feature, gap }));
      if (feature.activity === 'unrecorded') return [{ kind: 'unrecorded', feature }, ...gaps];
      return feature.health === 'empty' ? [{ kind: 'empty', feature }] : gaps;
    })
    .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
}
