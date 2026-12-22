import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import {
  approvers,
  areas,
  decisions,
  externalLinks,
  features,
  participants,
  people,
  responses,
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
};

export type TimelineEntry = {
  number: number;
  title: string;
  choice: string | null;
  status: Status;
  date: string;
  precision: 'day' | 'month';
  dateIsRecorded: boolean;
};

export async function getDecision(db: Db, number: number): Promise<DecisionView> {
  const [row] = await db
    .select({ d: decisions, feature: features, area: areas.name })
    .from(decisions)
    .innerJoin(features, eq(features.id, decisions.featureId))
    .innerJoin(areas, eq(areas.id, features.areaId))
    .where(eq(decisions.id, number));
  if (!row) throw new DomainError('not_found', `D-${number} não existe`);

  const [revs, answers, approverRows, participantRows, links] = await Promise.all([
    db.select().from(revisions).where(eq(revisions.decisionId, number)).orderBy(desc(revisions.n)),
    db
      .select({ r: responses })
      .from(responses)
      .innerJoin(revisions, eq(revisions.id, responses.revisionId))
      .where(eq(revisions.decisionId, number))
      .orderBy(asc(responses.id)),
    db.select().from(approvers).where(eq(approvers.decisionId, number)),
    db.select().from(participants).where(eq(participants.decisionId, number)),
    db.select().from(externalLinks).where(eq(externalLinks.decisionId, number)),
  ]);

  const personIds = new Set([
    row.d.recordedBy,
    ...revs.flatMap((r) => [r.author, r.decidedByPerson ?? r.author]),
    ...answers.map((a) => a.r.personId),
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
};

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
  };
}

export async function featureTimeline(db: Db, featureId: number): Promise<TimelineEntry[]> {
  const rows = await db
    .select({ d: decisions, r: revisions })
    .from(decisions)
    .innerJoin(revisions, eq(revisions.id, decisions.currentRevisionId))
    .where(eq(decisions.featureId, featureId));
  return rows
    .map(({ d, r }) => ({
      number: d.id,
      title: r.title,
      choice: r.choice,
      status: d.status,
      date: r.decidedOn ?? d.createdAt.toISOString().slice(0, 10),
      precision: r.decidedOn ? (r.decidedPrecision ?? 'day') : ('day' as const),
      dateIsRecorded: r.decidedOn === null,
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.number - b.number);
}
