import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { areas, decisions, features, retirements, revisions } from '../db/schema';
import { type Dated, dateOf } from './read';
import type { Status } from './types';

export type DecisionSummary = {
  number: number;
  title: string;
  choice: string | null;
  rationale: string | null;
  status: Status;
  area: string;
  feature: string;
  featureId: number;
  pendingApprovers: string[];
  /** The decision to follow today: itself, or the last one that replaced it. */
  currentNumber: number;
};

export type TimelineEntry = {
  number: number;
  title: string;
  choice: string | null;
  status: Status;
  date: string;
  precision: 'day' | 'month';
  dateIsRecorded: boolean;
  until: string | null;
  replacedBy: number | null;
};

/** Summaries in the order of the given numbers. */
export async function summaries(db: Db, numbers: number[]): Promise<DecisionSummary[]> {
  if (numbers.length === 0) return [];
  const rows = await db
    .select({
      number: decisions.id,
      title: revisions.title,
      choice: revisions.choice,
      rationale: revisions.rationale,
      status: decisions.status,
      area: areas.name,
      feature: features.name,
      featureId: features.id,
      pendingApprovers: sql<string[]>`case when ${decisions.status} = 'awaiting' then coalesce((
        select json_agg(p.name order by p.name) from approvers a join people p on p.id = a.person_id
        where a.decision_id = ${decisions.id} and not exists (
          select 1 from responses r where r.revision_id = ${decisions.currentRevisionId}
            and r.person_id = a.person_id and r.kind = 'approve')), '[]') else '[]' end`,
      currentNumber: sql<number>`(
        with recursive chain(id, depth) as (
          select ${decisions.id}, 0
          union all
          select t.successor_id, chain.depth + 1
          from chain join decisions o on o.id = chain.id and o.status = 'superseded'
          join retirements t on t.decision_id = chain.id and t.status = 'approved'
            and t.successor_id is not null
        ) select id from chain order by depth desc limit 1)`,
    })
    .from(decisions)
    .innerJoin(revisions, eq(revisions.id, decisions.currentRevisionId))
    .innerJoin(features, eq(features.id, decisions.featureId))
    .innerJoin(areas, eq(areas.id, features.areaId))
    .where(inArray(decisions.id, numbers));
  const byNumber = new Map(rows.map((r) => [r.number, r]));
  return numbers.flatMap((n) => byNumber.get(n) ?? []);
}

export type Queue = {
  approve: DecisionSummary[];
  acknowledge: DecisionSummary[];
  rationale: DecisionSummary[];
  retire: RetireItem[];
};

type RetireItem = {
  retirementId: number;
  decision: DecisionSummary;
  successor: DecisionSummary | null;
  reason: string | null;
};

/**
 * Requests to retire a decision this person approved. Someone who also approves the new one
 * answers there, once. Admins see the requests nobody active can answer.
 */
async function retireQueue(db: Db, personId: number): Promise<RetireItem[]> {
  const rows = await db.execute<{ id: number; old: number; next: number | null; reason: string }>(
    sql`select t.id, t.decision_id as old, t.successor_id as next, t.reason
      from retirements t left join decisions s on s.id = t.successor_id
      where t.status = 'pending' and (s.id is null or s.status = 'awaiting')
        and not exists (select 1 from approvers a
          where a.decision_id = t.successor_id and a.person_id = ${personId})
        and (exists (select 1 from approvers a
            where a.decision_id = t.decision_id and a.person_id = ${personId})
          or (exists (select 1 from people p where p.id = ${personId} and p.role = 'admin')
            and not exists (select 1 from approvers a join people p on p.id = a.person_id
              where a.decision_id = t.decision_id and p.active)))
      order by t.id`,
  );
  const found = new Map(
    (await summaries(db, [...new Set(rows.flatMap((r) => [r.old, r.next ?? r.old]))])).map((s) => [
      s.number,
      s,
    ]),
  );
  return rows.flatMap((r) => {
    const decision = found.get(r.old);
    if (!decision) return [];
    const successor = (r.next && found.get(r.next)) || null;
    return [{ retirementId: r.id, decision, successor, reason: r.reason }];
  });
}

export async function myQueue(db: Db, personId: number): Promise<Queue> {
  const isApprover = sql`exists (select 1 from approvers a
    where a.decision_id = ${decisions.id} and a.person_id = ${personId})`;
  const waitingRevision = sql`coalesce(${decisions.proposedRevisionId},
    case when ${decisions.status} = 'awaiting' then ${decisions.currentRevisionId} end)`;
  const numbers = async (where: ReturnType<typeof and>) =>
    (
      await db
        .select({ id: decisions.id })
        .from(decisions)
        .innerJoin(revisions, eq(revisions.id, decisions.currentRevisionId))
        .where(where)
        .orderBy(asc(decisions.id))
    ).map((r) => r.id);

  const [approve, acknowledge, rationale] = await Promise.all([
    numbers(
      and(
        isApprover,
        sql`${waitingRevision} is not null`,
        sql`not exists (select 1 from responses r where r.person_id = ${personId}
          and r.kind = 'approve' and r.revision_id = ${waitingRevision})`,
      ),
    ),
    numbers(
      and(
        eq(decisions.status, 'in_force'),
        sql`exists (select 1 from participants p
          where p.decision_id = ${decisions.id} and p.person_id = ${personId})`,
        sql`not exists (select 1 from responses r join revisions v on v.id = r.revision_id
          where v.decision_id = ${decisions.id} and r.person_id = ${personId} and r.kind = 'ack')`,
      ),
    ),
    numbers(
      and(
        inArray(decisions.status, ['awaiting', 'in_force']),
        isNull(decisions.proposedRevisionId),
        isNull(revisions.rationale),
        sql`not ${revisions.redactedFields} ? 'rationale'`,
        or(
          eq(revisions.decidedByPerson, personId),
          and(isNull(revisions.decidedByPerson), isApprover),
        ),
      ),
    ),
  ]);
  return {
    approve: await summaries(db, approve),
    acknowledge: await summaries(db, acknowledge),
    rationale: await summaries(db, rationale),
    retire: await retireQueue(db, personId),
  };
}

export async function featureTimeline(db: Db, featureId: number): Promise<TimelineEntry[]> {
  const rows = await db
    .select({ d: decisions, r: revisions })
    .from(decisions)
    .innerJoin(revisions, eq(revisions.id, decisions.currentRevisionId))
    .where(eq(decisions.featureId, featureId));
  const ends = await db
    .select({ old: retirements.decisionId, d: decisions, r: revisions })
    .from(retirements)
    .innerJoin(decisions, eq(decisions.id, retirements.successorId))
    .innerJoin(revisions, eq(revisions.id, decisions.currentRevisionId))
    .where(
      and(
        eq(retirements.status, 'approved'),
        inArray(decisions.status, ['in_force', 'superseded', 'revoked']),
        inArray(
          retirements.decisionId,
          rows.map((r) => r.d.id),
        ),
      ),
    );
  const endOf = new Map(ends.map((e) => [e.old, e]));
  const until = (d: Dated['d']) => {
    const end = endOf.get(d.id);
    return end ? dateOf(end) : (d.endedAt?.toISOString().slice(0, 10) ?? null);
  };
  return rows
    .map(({ d, r }) => ({
      number: d.id,
      title: r.title,
      choice: r.choice,
      status: d.status,
      date: dateOf({ d, r }),
      precision: r.decidedOn ? (r.decidedPrecision ?? 'day') : ('day' as const),
      dateIsRecorded: r.decidedOn === null,
      until: until(d),
      replacedBy: endOf.get(d.id)?.d.id ?? null,
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.number - b.number);
}

/** Reasons missing in decisions that are not already there to approve. */
export const onlyRationale = (q: Queue) =>
  q.rationale.filter((d) => !q.approve.some((a) => a.number === d.number));

export const countQueue = (q: Queue) =>
  q.approve.length + q.acknowledge.length + onlyRationale(q).length + q.retire.length;
