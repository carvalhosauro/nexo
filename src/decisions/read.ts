import { asc, desc, eq, getTableColumns, inArray, or } from 'drizzle-orm';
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

type ResponseView = {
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

type RelatedView = {
  kind: 'depends_on' | 'conflicts_with';
  direction: 'out' | 'in';
  number: number;
  title: string;
  status: Status;
};

type ReplacesView = {
  retirementId: number;
  number: number;
  title: string;
  choice: string | null;
  status: 'pending' | 'approved' | 'rejected';
  reason: string | null;
};

/** A pending request to retire this decision. */
type RequestView = {
  retirementId: number;
  kind: 'supersede' | 'revoke';
  reason: string | null;
  requestedBy: PersonRef;
  successor: number | null;
};

type RevisionRow = typeof revisions.$inferSelect;
type RetirementRow = typeof retirements.$inferSelect;
type ResponseRow = typeof responses.$inferSelect;
/** A decision with the text it shows today. */
export type Dated = { d: typeof decisions.$inferSelect; r: RevisionRow };

/** The day it was decided, or the day it was recorded when nobody said. */
export const dateOf = ({ d, r }: Dated) => r.decidedOn ?? d.createdAt.toISOString().slice(0, 10);

async function loadDecision(db: Db, number: number) {
  const [row] = await db
    .select({ d: decisions, feature: features, area: areas.name })
    .from(decisions)
    .innerJoin(features, eq(features.id, decisions.featureId))
    .innerJoin(areas, eq(areas.id, features.areaId))
    .where(eq(decisions.id, number));
  if (!row) throw new DomainError('not_found', `D-${number} não existe`);
  return row;
}

const loadParts = (db: Db, number: number) =>
  Promise.all([
    db.select().from(revisions).where(eq(revisions.decisionId, number)).orderBy(desc(revisions.n)),
    db
      .select(getTableColumns(responses))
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
  ]);

/** The given decisions with the text each one shows today. */
async function loadOthers(db: Db, numbers: number[]): Promise<Map<number, Dated>> {
  const rows = await db
    .select({ d: decisions, r: revisions })
    .from(decisions)
    .innerJoin(revisions, eq(revisions.id, decisions.currentRevisionId))
    .where(inArray(decisions.id, numbers));
  return new Map(rows.map((o) => [o.d.id, o]));
}

type Ref = (id: number) => PersonRef;

async function loadNames(db: Db, ids: number[]): Promise<Ref> {
  const rows = await db
    .select({ id: people.id, name: people.name })
    .from(people)
    .where(inArray(people.id, [...new Set(ids)]));
  const names = new Map(rows.map((p) => [p.id, p.name]));
  return (id) => ({ id, name: names.get(id) ?? '?' });
}

function decidedBy(r: RevisionRow, ref: Ref): RevisionView['decidedBy'] {
  if (r.decidedByPerson) return { personId: r.decidedByPerson, name: ref(r.decidedByPerson).name };
  return r.decidedByName ? { personId: null, name: r.decidedByName } : null;
}

const revisionView = (r: RevisionRow, answers: ResponseRow[], ref: Ref): RevisionView => ({
  id: r.id,
  n: r.n,
  title: r.title,
  choice: r.choice,
  rationale: r.rationale,
  before: r.before,
  options: r.options,
  premises: r.premises,
  sources: r.sources,
  decidedBy: decidedBy(r, ref),
  decidedOn: r.decidedOn ? { date: r.decidedOn, precision: r.decidedPrecision ?? 'day' } : null,
  author: ref(r.author),
  via: r.via,
  createdAt: r.createdAt,
  redactedFields: r.redactedFields,
  responses: answers
    .filter((a) => a.revisionId === r.id)
    .map((a) => ({
      person: ref(a.personId),
      kind: a.kind,
      reason: a.reason,
      via: a.via,
      at: a.createdAt,
    })),
});

function relatedView(
  number: number,
  l: typeof decisionLinks.$inferSelect,
  others: Map<number, Dated>,
): RelatedView[] {
  const direction = l.fromId === number ? 'out' : 'in';
  const other = others.get(direction === 'out' ? l.toId : l.fromId);
  if (!other) return [];
  const { d, r } = other;
  return [{ kind: l.kind, direction, number: d.id, title: r.title, status: d.status }];
}

const answered = (rev: RevisionView, kind: ResponseView['kind'], personId: number) =>
  rev.responses.some((a) => a.kind === kind && a.person.id === personId);

export async function getDecision(db: Db, number: number): Promise<DecisionView> {
  const row = await loadDecision(db, number);
  const { d } = row;

  const [revs, answers, approverRows, participantRows, links, retires, related] = await loadParts(
    db,
    number,
  );
  const others = await loadOthers(db, [
    number,
    ...retires.flatMap((r) => [r.decisionId, r.successorId ?? r.decisionId]),
    ...related.flatMap((l) => [l.fromId, l.toId]),
  ]);
  const ref = await loadNames(db, [
    d.recordedBy,
    ...revs.flatMap((r) => [r.author, r.decidedByPerson ?? r.author]),
    ...retires.map((r) => r.requestedBy),
    ...[...answers, ...approverRows, ...participantRows].map((a) => a.personId),
  ]);

  const history = revs.map((r) => revisionView(r, answers, ref));
  const current = history.find((h) => h.id === d.currentRevisionId);
  if (!current) throw new Error(`decision ${number} has no current revision`);
  const proposed = history.find((h) => h.id === d.proposedRevisionId) ?? null;
  const waiting = proposed ?? (d.status === 'awaiting' ? current : null);

  return {
    number,
    status: d.status,
    area: row.area,
    feature: { id: row.feature.id, name: row.feature.name },
    squad: d.squad,
    recordedBy: ref(d.recordedBy),
    recordedVia: d.recordedVia,
    createdAt: d.createdAt,
    approvedAt: d.approvedAt,
    endedAt: d.endedAt,
    reviewNeeded: d.reviewNeeded,
    current,
    proposed,
    history,
    approvers: approverRows.map((a) => ({
      person: ref(a.personId),
      approved: answered(current, 'approve', a.personId),
    })),
    pendingApprovers: approverRows
      .filter((a) => waiting && !answered(waiting, 'approve', a.personId))
      .map((a) => ref(a.personId)),
    participants: participantRows.map((p) => ({
      person: ref(p.personId),
      seenRevision: history.find((h) => answered(h, 'ack', p.personId))?.n ?? null,
    })),
    links: links.map(({ kind, url }) => ({ kind, url })),
    related: related.flatMap((l) => relatedView(number, l, others)),
    ...retirementViews(number, retires, others, ref),
  };
}

const replacesView = (own: RetirementRow, { d, r }: Dated): ReplacesView => ({
  retirementId: own.id,
  number: d.id,
  title: r.title,
  choice: r.choice,
  status: own.status,
  reason: own.resolvedReason,
});

const requestView = (r: RetirementRow, ref: Ref): RequestView => ({
  retirementId: r.id,
  kind: r.kind,
  reason: r.reason,
  requestedBy: ref(r.requestedBy),
  successor: r.successorId,
});

function replacedByView(next: Dated | undefined): DecisionView['replacedBy'] {
  if (!next) return null;
  const { d, r } = next;
  return { number: d.id, title: r.title, date: dateOf(next), approvedAt: d.approvedAt };
}

function retirementViews(
  number: number,
  retires: RetirementRow[],
  others: Map<number, Dated>,
  ref: Ref,
): Pick<DecisionView, 'replaces' | 'replacedBy' | 'requests' | 'revocation'> {
  const own = retires.find((r) => r.successorId === number);
  const old = own && others.get(own.decisionId);
  const about = retires.filter((r) => r.decisionId === number);
  const ended = others.get(number)?.d.endedAt ? about.find((r) => r.status === 'approved') : null;
  return {
    replaces: old ? replacesView(own, old) : null,
    replacedBy: replacedByView(others.get(ended?.successorId ?? 0)),
    requests: about.filter((r) => r.status === 'pending').map((r) => requestView(r, ref)),
    revocation:
      ended?.kind === 'revoke'
        ? { reason: ended.reason, requestedBy: ref(ended.requestedBy), at: ended.resolvedAt }
        : null,
  };
}
