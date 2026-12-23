import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
  vector,
} from 'drizzle-orm/pg-core';
import type { DecisionOption, Role, Source, Status, Via } from '../decisions/types';

const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });
const at = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => at('created_at').notNull().defaultNow();

export const people = pgTable('people', {
  id: serial('id').primaryKey(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  role: text('role').$type<Role>().notNull().default('member'),
  active: boolean('active').notNull().default(true),
  lang: text('lang').$type<'pt-BR' | 'en'>(),
  chatUser: text('chat_user').unique(),
  chatSpace: text('chat_space'),
  /** When they closed the first steps. */
  welcomedAt: at('welcomed_at'),
  createdAt: createdAt(),
});

const personId = (name = 'person_id') => integer(name).references(() => people.id);

export const sessions = pgTable('sessions', {
  tokenHash: text('token_hash').primaryKey(),
  personId: personId().notNull(),
  kind: text('kind').$type<'web' | 'cli'>().notNull(),
  createdAt: createdAt(),
  expiresAt: at('expires_at').notNull(),
  revokedAt: at('revoked_at'),
});

export const entryLinks = pgTable('entry_links', {
  tokenHash: text('token_hash').primaryKey(),
  personId: personId().notNull(),
  createdAt: createdAt(),
  expiresAt: at('expires_at').notNull(),
  usedAt: at('used_at'),
});

export const deviceCodes = pgTable('device_codes', {
  deviceHash: text('device_hash').primaryKey(),
  userCode: text('user_code').notNull().unique(),
  personId: personId(),
  expiresAt: at('expires_at').notNull(),
});

export const areas = pgTable('areas', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
});

export const features = pgTable('features', {
  id: serial('id').primaryKey(),
  areaId: integer('area_id')
    .notNull()
    .references(() => areas.id),
  name: text('name').notNull(),
  mergedInto: integer('merged_into').references((): AnyPgColumn => features.id),
  /** The day an agent last looked this feature up. Never who, nor what for. */
  consultedOn: date('consulted_on'),
  createdAt: createdAt(),
});

export const featureAliases = pgTable(
  'feature_aliases',
  {
    featureId: integer('feature_id')
      .notNull()
      .references(() => features.id),
    name: text('name').notNull(),
  },
  (t) => [primaryKey({ columns: [t.featureId, t.name] })],
);

export const decisions = pgTable(
  'decisions',
  {
    id: serial('id').primaryKey(),
    featureId: integer('feature_id')
      .notNull()
      .references(() => features.id),
    squad: text('squad'),
    status: text('status').$type<Status>().notNull(),
    currentRevisionId: integer('current_revision_id').references((): AnyPgColumn => revisions.id),
    proposedRevisionId: integer('proposed_revision_id').references((): AnyPgColumn => revisions.id),
    recordedBy: personId('recorded_by').notNull(),
    recordedVia: text('recorded_via').$type<Via>().notNull(),
    reviewNeeded: boolean('review_needed').notNull().default(false),
    createdAt: createdAt(),
    approvedAt: at('approved_at'),
    endedAt: at('ended_at'),
  },
  (t) => [index('decisions_feature').on(t.featureId)],
);

export const revisions = pgTable(
  'revisions',
  {
    id: serial('id').primaryKey(),
    decisionId: integer('decision_id')
      .notNull()
      .references(() => decisions.id),
    n: integer('n').notNull(),
    title: text('title').notNull(),
    choice: text('choice'),
    rationale: text('rationale'),
    before: text('before'),
    options: jsonb('options').$type<DecisionOption[]>().notNull().default([]),
    premises: jsonb('premises').$type<string[]>().notNull().default([]),
    sources: jsonb('sources').$type<Source[]>().notNull().default([]),
    decidedByPerson: personId('decided_by_person'),
    decidedByName: text('decided_by_name'),
    decidedOn: date('decided_on'),
    decidedPrecision: text('decided_precision').$type<'day' | 'month'>(),
    author: personId('author').notNull(),
    via: text('via').$type<Via>().notNull(),
    createdAt: createdAt(),
    redactedAt: at('redacted_at'),
    search: tsvector('search').generatedAlwaysAs(
      sql`dt_search(title, choice, rationale, options, premises, sources)`,
    ),
    redactedFields: jsonb('redacted_fields').$type<string[]>().notNull().default([]),
    embedding: vector('embedding', { dimensions: 384 }),
    embeddingModel: text('embedding_model'),
  },
  (t) => [
    uniqueIndex('revisions_decision_n').on(t.decisionId, t.n),
    index('revisions_search').using('gin', t.search),
  ],
);

const decisionId = (name = 'decision_id') =>
  integer(name)
    .notNull()
    .references(() => decisions.id);

export const approvers = pgTable(
  'approvers',
  { decisionId: decisionId(), personId: personId().notNull() },
  (t) => [primaryKey({ columns: [t.decisionId, t.personId] })],
);

export const participants = pgTable(
  'participants',
  { decisionId: decisionId(), personId: personId().notNull() },
  (t) => [primaryKey({ columns: [t.decisionId, t.personId] })],
);

export const responses = pgTable(
  'responses',
  {
    id: serial('id').primaryKey(),
    revisionId: integer('revision_id')
      .notNull()
      .references(() => revisions.id),
    personId: personId().notNull(),
    kind: text('kind').$type<'approve' | 'contest' | 'ack'>().notNull(),
    reason: text('reason'),
    via: text('via').$type<Via>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('responses_once').on(t.revisionId, t.personId, t.kind)],
);

export const retirements = pgTable('retirements', {
  id: serial('id').primaryKey(),
  decisionId: decisionId(),
  kind: text('kind').$type<'supersede' | 'revoke'>().notNull(),
  successorId: integer('successor_id').references(() => decisions.id),
  reason: text('reason'),
  requestedBy: personId('requested_by').notNull(),
  status: text('status').$type<'pending' | 'approved' | 'rejected'>().notNull().default('pending'),
  resolvedBy: personId('resolved_by'),
  resolvedReason: text('resolved_reason'),
  resolvedAt: at('resolved_at'),
  createdAt: createdAt(),
});

export const decisionLinks = pgTable(
  'decision_links',
  {
    fromId: decisionId('from_id'),
    toId: decisionId('to_id'),
    kind: text('kind').$type<'depends_on' | 'conflicts_with'>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.fromId, t.toId, t.kind] })],
);

export const externalLinks = pgTable(
  'external_links',
  {
    decisionId: decisionId(),
    kind: text('kind').$type<'pr' | 'card' | 'doc'>().notNull(),
    url: text('url').notNull(),
  },
  (t) => [primaryKey({ columns: [t.decisionId, t.url] })],
);

export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  personId: personId().notNull(),
  kind: text('kind').$type<'approve' | 'retire' | 'ack' | 'contested'>().notNull(),
  decisionId: decisionId(),
  revisionId: integer('revision_id')
    .notNull()
    .references(() => revisions.id),
  dedupeKey: text('dedupe_key').notNull().unique(),
  sendAfter: at('send_after').notNull().defaultNow(),
  sentAt: at('sent_at'),
  attempts: integer('attempts').notNull().default(0),
  lastError: text('last_error'),
});

/** A Google Chat account waiting for its owner to confirm it on the web. */
export const chatLinks = pgTable('chat_links', {
  tokenHash: text('token_hash').primaryKey(),
  chatUser: text('chat_user').notNull(),
  chatSpace: text('chat_space').notNull(),
  email: text('email'),
  expiresAt: at('expires_at').notNull(),
});

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    personId: personId().notNull(),
    key: text('key').notNull(),
    requestHash: text('request_hash').notNull(),
    response: jsonb('response'),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.personId, t.key] })],
);

export const auditLog = pgTable('audit_log', {
  id: serial('id').primaryKey(),
  personId: personId().notNull(),
  via: text('via').$type<Via>().notNull(),
  action: text('action').notNull(),
  entity: text('entity').notNull(),
  entityId: integer('entity_id').notNull(),
  data: jsonb('data'),
  at: at('at').notNull().defaultNow(),
});
