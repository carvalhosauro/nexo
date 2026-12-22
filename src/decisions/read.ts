import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import {
  approvers,
  areas,
  decisionLinks,
  decisions,
  externalLinks,
  features,
  participants,
  people,
  responses,
  retirements,
  revisions,
} from '../db/schema';
import {
  type DecisionOption,
  DomainError,
  type LinkKind,
  type PersonRef,
  type Source,
  type Status,
  type Via,
} from './types';

export type ResponseView = {
  person: PersonRef;
  kind: 'approve' | 'contest' | 'ack';
  reason: string | null;
  via: Via;
  at: Date;
};

export type RevisionView = {
  id: number;
  n: number;
  title: string;
  choice: string | null;
  rationale: string | null;
  before: string | null;
  options: DecisionOption[];
  premises: string[];
  sources: Source[];
  decidedBy: { personId: number | null; name: string } | null;
  decidedOn: { date: string; precision: 'day' | 'month' } | null;
  author: PersonRef;
  via: Via;
  createdAt: Date;
  redactedFields: string[];
  responses: ResponseView[];
};

export type DecisionView = {
  number: number;
  status: Status;
  area: string;
  feature: { id: number; name: string };
  squad: string | null;
  recordedBy: PersonRef;
  recordedVia: Via;
  createdAt: Date;
  approvedAt: Date | null;
  endedAt: Date | null;
  reviewNeeded: boolean;
  current: RevisionView;
  proposed: RevisionView | null;
  history: RevisionView[];
  approvers: { person: PersonRef; approved: boolean }[];
  pendingApprovers: PersonRef[];
  participants: { person: PersonRef; seenRevision: number | null }[];
  links: { kind: LinkKind; url: string }[];
  related: RelatedView[];
  /** The decision this one replaces or asks to replace. */
  replaces: ReplacesView | null;
  /** The decision that took this one's place. */
  replacedBy: { number: number; title: string; date: string; approvedAt: Date | null } | null;
  requests: RequestView[];
  revocation: { reason: string | null; requestedBy: PersonRef; at: Date | null } | null;
};

export type RelatedView = {
  kind: 'depends_on' | 'conflicts_with';
  direction: 'out' | 'in';
  number: number;
  title: string;
  status: Status;
};

export type ReplacesView = {
  retirementId: number;
  number: number;
  title: string;
  choice: string | null;
  status: 'pending' | 'approved' | 'rejected';
  reason: string | null;
};

/** A pending request to retire this decision. */
export type RequestView = {
  retirementId: number;
  kind: 'supersede' | 'revoke';
  reason: string | null;
  requestedBy: PersonRef;
  successor: number | null;
};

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

export async function getDecision(db: Db, number: number): Promise<DecisionView> {
  const [row] = await db
    .select({ d: decisions, feature: features, area: areas.name })
    .from(decisions)
    .innerJoin(features, eq(features.id, decisions.featureId))
    .innerJoin(areas, eq(areas.id, features.areaId))
    .where(eq(decisions.id, number));
  if (!row) throw new DomainError('not_found', `D-${number} não existe`);

  const [revs, answers, approverRows, participantRows, links, retires, related] = await Promise.all(
    [
      db
        .select()
        .from(revisions)
        .where(eq(revisions.decisionId, number))
        .orderBy(desc(revisions.n)),
      db
        .select({ r: responses })
        .from(responses)
        .innerJoin(revisions, eq(revisions.id, responses.revisionId))
        .where(eq(revisions.decisionId, number))
        .orderBy(asc(responses.id)),
      db.select().from(approvers).where(eq(approvers.decisionId, number)),
      db.select().from(participants).where(eq(participants.decisionId, number)),
      db.select().from(externalLinks).where(eq(externalLinks.decisionId, number)),
      db
        .select()
        .from(retirements)
        .where(or(eq(retirements.decisionId, number), eq(retirements.successorId, number))),
      db
        .select()
        .from(decisionLinks)
        .where(or(eq(decisionLinks.fromId, number), eq(decisionLinks.toId, number))),
    ],
  );
  const others = new Map(
    (
      await db
        .select({ d: decisions, r: revisions })
        .from(decisions)
        .innerJoin(revisions, eq(revisions.id, decisions.currentRevisionId))
        .where(
          inArray(decisions.id, [
            number,
            ...retires.flatMap((r) => [r.decisionId, r.successorId ?? r.decisionId]),
            ...related.flatMap((l) => [l.fromId, l.toId]),
          ]),
        )
    ).map((o) => [o.d.id, o]),
  );

  const personIds = new Set([
    row.d.recordedBy,
    ...revs.flatMap((r) => [r.author, r.decidedByPerson ?? r.author]),
    ...answers.map((a) => a.r.personId),
    ...retires.map((r) => r.requestedBy),
    ...[...approverRows, ...participantRows].map((a) => a.personId),
  ]);
  const names = new Map(
    (
      await db
        .select({ id: people.id, name: people.name })
        .from(people)
        .where(inArray(people.id, [...personIds]))
    ).map((p) => [p.id, p.name]),
  );
  const ref = (id: number): PersonRef => ({ id, name: names.get(id) ?? '?' });

  const history = revs.map(
    (r): RevisionView => ({
      id: r.id,
      n: r.n,
      title: r.title,
      choice: r.choice,
      rationale: r.rationale,
      before: r.before,
      options: r.options,
      premises: r.premises,
      sources: r.sources,
      decidedBy: r.decidedByPerson
        ? { personId: r.decidedByPerson, name: ref(r.decidedByPerson).name }
        : r.decidedByName
          ? { personId: null, name: r.decidedByName }
          : null,
      decidedOn: r.decidedOn ? { date: r.decidedOn, precision: r.decidedPrecision ?? 'day' } : null,
      author: ref(r.author),
      via: r.via,
      createdAt: r.createdAt,
      redactedFields: r.redactedFields,
      responses: answers
        .filter((a) => a.r.revisionId === r.id)
        .map(({ r: a }) => ({
          person: ref(a.personId),
          kind: a.kind,
          reason: a.reason,
          via: a.via,
          at: a.createdAt,
        })),
    }),
  );
  const current = history.find((h) => h.id === row.d.currentRevisionId);
  if (!current) throw new Error(`decision ${number} has no current revision`);
  const proposed = history.find((h) => h.id === row.d.proposedRevisionId) ?? null;

  const approvedOn = (rev: RevisionView, id: number) =>
    rev.responses.some((a) => a.kind === 'approve' && a.person.id === id);
  const waiting = proposed ?? (row.d.status === 'awaiting' ? current : null);

  return {
    number,
    status: row.d.status,
    area: row.area,
    feature: { id: row.feature.id, name: row.feature.name },
    squad: row.d.squad,
    recordedBy: ref(row.d.recordedBy),
    recordedVia: row.d.recordedVia,
    createdAt: row.d.createdAt,
    approvedAt: row.d.approvedAt,
    endedAt: row.d.endedAt,
    reviewNeeded: row.d.reviewNeeded,
    current,
    proposed,
    history,
    approvers: approverRows.map((a) => ({
      person: ref(a.personId),
      approved: approvedOn(current, a.personId),
    })),
    pendingApprovers: waiting
      ? approverRows.filter((a) => !approvedOn(waiting, a.personId)).map((a) => ref(a.personId))
      : [],
    participants: participantRows.map((p) => ({
      person: ref(p.personId),
      seenRevision:
        history.find((h) => h.responses.some((a) => a.kind === 'ack' && a.person.id === p.personId))
          ?.n ?? null,
    })),
    links: links.map(({ kind, url }) => ({ kind, url })),
    related: related.flatMap((l) => {
      const direction = l.fromId === number ? 'out' : 'in';
      const other = others.get(direction === 'out' ? l.toId : l.fromId);
      if (!other) return [];
      const { d, r } = other;
      return [{ kind: l.kind, direction, number: d.id, title: r.title, status: d.status }];
    }),
    ...retirementViews(number, retires, others, ref),
  };
}

type Other = { d: typeof decisions.$inferSelect; r: typeof revisions.$inferSelect };

const dateOf = ({ d, r }: Other) => r.decidedOn ?? d.createdAt.toISOString().slice(0, 10);

function retirementViews(
  number: number,
  retires: (typeof retirements.$inferSelect)[],
  others: Map<number, Other>,
  ref: (id: number) => PersonRef,
): Pick<DecisionView, 'replaces' | 'replacedBy' | 'requests' | 'revocation'> {
  const own = retires.find((r) => r.successorId === number);
  const old = own && others.get(own.decisionId);
  const about = retires.filter((r) => r.decisionId === number);
  const ended = others.get(number)?.d.endedAt ? about.find((r) => r.status === 'approved') : null;
  const successor = ended?.successorId ? others.get(ended.successorId) : undefined;
  return {
    replaces:
      own && old
        ? {
            retirementId: own.id,
            number: old.d.id,
            title: old.r.title,
            choice: old.r.choice,
            status: own.status,
            reason: own.resolvedReason,
          }
        : null,
    replacedBy: successor
      ? {
          number: successor.d.id,
          title: successor.r.title,
          date: dateOf(successor),
          approvedAt: successor.d.approvedAt,
        }
      : null,
    requests: about
      .filter((r) => r.status === 'pending')
      .map((r) => ({
        retirementId: r.id,
        kind: r.kind,
        reason: r.reason,
        requestedBy: ref(r.requestedBy),
        successor: r.successorId,
      })),
    revocation:
      ended?.kind === 'revoke'
        ? { reason: ended.reason, requestedBy: ref(ended.requestedBy), at: ended.resolvedAt }
        : null,
  };
}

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

export type RetireItem = {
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
  const until = (d: Other['d']) => {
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
