import { and, eq, inArray, max, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../audit';
import type { Db } from '../db/client';
import {
  approvers,
  decisions,
  externalLinks,
  features,
  participants,
  people,
  responses,
  revisions,
} from '../db/schema';
import { ask, tellParticipants } from '../jobs/notify';
import {
  type DraftInput,
  draftSchema,
  linkSchema,
  parse,
  personIds,
  rationaleSchema,
  reasonSchema,
} from './draft';
import { settle } from './respond';
import { reopenRequest } from './retire';
import { type Actor, DomainError, type Status } from './types';

const WRITE_LOCK = 7_263_001;

export type DecisionRow = typeof decisions.$inferSelect;
export type RevisionRow = typeof revisions.$inferSelect;
export type Saved = { number: number; revisionId: number; status: Status };

/**
 * Locks the decision for the rest of the transaction. All decision writes take turns on one
 * advisory lock: replacing touches the old decision, its rivals and its dependents, and writes
 * are rare enough that ordering row locks would not pay off.
 */
export async function lock(tx: Db, number: number): Promise<DecisionRow> {
  await tx.execute(sql`select pg_advisory_xact_lock(${WRITE_LOCK})`);
  const [row] = await tx.select().from(decisions).where(eq(decisions.id, number)).for('update');
  if (!row) throw new DomainError('not_found', `D-${number} não existe`);
  return row;
}

export async function revision(tx: Db, id: number | null): Promise<RevisionRow> {
  const [row] = await tx
    .select()
    .from(revisions)
    .where(eq(revisions.id, id ?? 0));
  if (!row) throw new DomainError('not_found', 'Versão não encontrada');
  return row;
}

export async function approverIdsOf(tx: Db, number: number): Promise<number[]> {
  const rows = await tx.select().from(approvers).where(eq(approvers.decisionId, number));
  return rows.map((r) => r.personId);
}

async function assertActive(tx: Db, ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  const rows = await tx
    .select({ id: people.id })
    .from(people)
    .where(and(inArray(people.id, ids), eq(people.active, true)));
  if (rows.length !== new Set(ids).size) {
    throw new DomainError('invalid', 'Pessoa inexistente ou inativa');
  }
}

/** Follows merges, so an old feature id keeps working. */
async function liveFeature(tx: Db, id: number): Promise<number> {
  const [row] = await tx.select().from(features).where(eq(features.id, id));
  if (!row) throw new DomainError('invalid', 'Feature inexistente');
  return row.mergedInto ? liveFeature(tx, row.mergedInto) : row.id;
}

const defaultApprovers = (input: DraftInput): number[] =>
  input.decidedBy && 'personId' in input.decidedBy ? [input.decidedBy.personId] : [];

async function replaceApprovers(tx: Db, number: number, ids: number[]): Promise<void> {
  await tx.delete(approvers).where(eq(approvers.decisionId, number));
  if (ids.length)
    await tx.insert(approvers).values(ids.map((personId) => ({ decisionId: number, personId })));
}

async function replaceParticipants(tx: Db, number: number, ids: number[]): Promise<void> {
  await tx.delete(participants).where(eq(participants.decisionId, number));
  if (ids.length)
    await tx.insert(participants).values(ids.map((personId) => ({ decisionId: number, personId })));
}

async function replaceLinks(tx: Db, number: number, links: DraftInput['links']): Promise<void> {
  await tx.delete(externalLinks).where(eq(externalLinks.decisionId, number));
  if (links.length)
    await tx
      .insert(externalLinks)
      .values(links.map((l) => ({ decisionId: number, ...l })))
      .onConflictDoNothing();
}

const content = (input: DraftInput) => ({
  title: input.title,
  choice: input.choice,
  rationale: input.rationale,
  before: input.before,
  options: input.options,
  premises: input.premises,
  sources: input.sources,
  decidedByPerson:
    input.decidedBy && 'personId' in input.decidedBy ? input.decidedBy.personId : null,
  decidedByName: input.decidedBy && 'name' in input.decidedBy ? input.decidedBy.name : null,
  decidedOn: input.decidedOn?.date ?? null,
  decidedPrecision: input.decidedOn?.precision ?? null,
});

type Content = ReturnType<typeof content>;

async function addRevision(tx: Db, actor: Actor, number: number, values: Content) {
  const [last] = await tx
    .select({ n: max(revisions.n) })
    .from(revisions)
    .where(eq(revisions.decisionId, number));
  const [row] = await tx
    .insert(revisions)
    .values({
      ...values,
      decisionId: number,
      n: (last?.n ?? 0) + 1,
      author: actor.personId,
      via: actor.via,
    })
    .returning();
  if (!row) throw new Error('revision not inserted');
  return row;
}

export async function insertDecision(tx: Db, actor: Actor, input: DraftInput): Promise<Saved> {
  const approverIds = input.approverIds.length ? input.approverIds : defaultApprovers(input);
  await assertActive(tx, [...approverIds, ...input.participantIds]);
  if (input.decidedBy && 'personId' in input.decidedBy) {
    const [who] = await tx.select().from(people).where(eq(people.id, input.decidedBy.personId));
    if (!who) throw new DomainError('invalid', 'Pessoa inexistente');
  }
  const status: Status = input.choice === null ? 'open' : 'awaiting';
  const [row] = await tx
    .insert(decisions)
    .values({
      featureId: await liveFeature(tx, input.featureId),
      squad: input.squad,
      status,
      recordedBy: actor.personId,
      recordedVia: actor.via,
    })
    .returning();
  if (!row) throw new Error('decision not inserted');
  const rev = await addRevision(tx, actor, row.id, content(input));
  await tx.update(decisions).set({ currentRevisionId: rev.id }).where(eq(decisions.id, row.id));
  await replaceApprovers(tx, row.id, approverIds);
  await replaceParticipants(tx, row.id, input.participantIds);
  await replaceLinks(tx, row.id, input.links);
  await audit(tx, actor, 'create', 'decision', row.id, { revision: rev.id, status });
  return { number: row.id, revisionId: rev.id, status };
}

export async function createDecision(db: Db, actor: Actor, raw: DraftInput): Promise<Saved> {
  const input = parse(draftSchema, raw);
  return db.transaction(async (tx) => {
    const saved = await insertDecision(tx, actor, input);
    await ask(tx, saved.number);
    return saved;
  });
}

const EDITABLE: Status[] = ['open', 'awaiting', 'contested'];

async function assertCanSetApprovers(tx: Db, actor: Actor, row: DecisionRow): Promise<void> {
  if (actor.role === 'admin') return;
  const [answered] = await tx
    .select({ id: responses.id })
    .from(responses)
    .innerJoin(revisions, eq(revisions.id, responses.revisionId))
    .where(and(eq(revisions.decisionId, row.id), inArray(responses.kind, ['approve', 'contest'])))
    .limit(1);
  if (row.recordedBy !== actor.personId || answered) {
    throw new DomainError(
      'forbidden',
      'Só quem registrou troca aprovadores, e só antes da primeira resposta. Depois, um administrador.',
    );
  }
}

const sameIds = (a: number[], b: number[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

export async function reviseDecision(
  db: Db,
  actor: Actor,
  number: number,
  raw: DraftInput,
  baseRevisionId: number,
): Promise<Saved> {
  const input = parse(draftSchema, raw);
  return db.transaction(async (tx) => {
    const row = await lock(tx, number);
    const current = await approverIdsOf(tx, number);
    if (
      actor.role !== 'admin' &&
      row.recordedBy !== actor.personId &&
      !current.includes(actor.personId)
    ) {
      throw new DomainError('forbidden', 'Só quem registrou, aprovadores e administradores editam');
    }
    if (!EDITABLE.includes(row.status)) {
      throw new DomainError('invalid', 'Decisão em vigor não se edita: registre uma substituta');
    }
    if (row.currentRevisionId !== baseRevisionId) {
      throw new DomainError('stale', 'Outra pessoa mudou esta decisão. Veja a versão atual.');
    }
    const wanted = input.approverIds.length
      ? input.approverIds
      : current.length
        ? current
        : defaultApprovers(input);
    await assertActive(tx, input.participantIds);
    if (!sameIds(wanted, current)) {
      await assertCanSetApprovers(tx, actor, row);
      await assertActive(tx, wanted);
      await replaceApprovers(tx, number, wanted);
    }
    const status: Status = input.choice === null ? 'open' : 'awaiting';
    const rev = await addRevision(tx, actor, number, content(input));
    await tx
      .update(decisions)
      .set({
        currentRevisionId: rev.id,
        status,
        squad: input.squad,
        featureId: await liveFeature(tx, input.featureId),
      })
      .where(eq(decisions.id, number));
    await replaceParticipants(tx, number, input.participantIds);
    await replaceLinks(tx, number, input.links);
    await reopenRequest(tx, number);
    await ask(tx, number);
    await audit(tx, actor, 'revise', 'decision', number, { revision: rev.id, status });
    return { number, revisionId: rev.id, status };
  });
}

export async function completeRationale(
  db: Db,
  actor: Actor,
  number: number,
  rawRationale: string,
  baseRevisionId: number,
): Promise<{ revisionId: number }> {
  const rationale = parse(rationaleSchema, rawRationale);
  return db.transaction(async (tx) => {
    const row = await lock(tx, number);
    if (row.currentRevisionId !== baseRevisionId) {
      throw new DomainError('stale', 'Outra pessoa mudou esta decisão. Veja a versão atual.');
    }
    const current = await revision(tx, row.currentRevisionId);
    if (!['open', 'awaiting', 'in_force'].includes(row.status)) {
      throw new DomainError('invalid', 'Esta decisão não aceita mais um porquê');
    }
    if (current.rationale !== null || current.redactedFields.includes('rationale')) {
      throw new DomainError('invalid', 'O porquê já foi registrado');
    }
    if (row.proposedRevisionId !== null) {
      throw new DomainError('invalid', 'Já há um porquê sugerido aguardando aprovação');
    }
    const { id, n, search, embedding, embeddingModel, createdAt, ...kept } = current;
    const rev = await addRevision(tx, actor, number, { ...kept, rationale });
    await tx
      .update(decisions)
      .set(
        row.status === 'in_force' ? { proposedRevisionId: rev.id } : { currentRevisionId: rev.id },
      )
      .where(eq(decisions.id, number));
    if (row.status !== 'in_force') await reopenRequest(tx, number);
    await ask(tx, number);
    await audit(tx, actor, 'rationale', 'decision', number, { revision: rev.id });
    return { revisionId: rev.id };
  });
}

export async function setApprovers(
  db: Db,
  actor: Actor,
  number: number,
  rawIds: number[],
): Promise<void> {
  const ids = parse(personIds, rawIds);
  if (ids.length === 0) throw new DomainError('invalid', 'Indique ao menos um aprovador');
  return db.transaction(async (tx) => {
    const row = await lock(tx, number);
    await assertCanSetApprovers(tx, actor, row);
    await assertActive(tx, ids);
    const before = await approverIdsOf(tx, number);
    await replaceApprovers(tx, number, ids);
    await audit(tx, actor, 'approvers', 'decision', number, { before, after: ids });
    await settle(tx, actor, number);
    await ask(tx, number);
  });
}

const metadataSchema = z.object({
  featureId: z.number().int().positive().optional(),
  squad: z.string().trim().max(100).nullable().optional(),
  participantIds: personIds.optional(),
  links: z.array(linkSchema).max(30).optional(),
});
export type MetadataPatch = z.input<typeof metadataSchema>;

export async function updateMetadata(
  db: Db,
  actor: Actor,
  number: number,
  raw: MetadataPatch,
): Promise<void> {
  const patch = parse(metadataSchema, raw);
  return db.transaction(async (tx) => {
    await lock(tx, number);
    // Someone looked at it again, so the "base changed" warning is answered.
    const set: Partial<DecisionRow> = { reviewNeeded: false };
    if (patch.featureId) set.featureId = await liveFeature(tx, patch.featureId);
    if (patch.squad !== undefined) set.squad = patch.squad || null;
    await tx.update(decisions).set(set).where(eq(decisions.id, number));
    // Zod fills the default for a missing list, so ask the raw patch what was sent.
    if (raw.participantIds && patch.participantIds) {
      await assertActive(tx, patch.participantIds);
      await replaceParticipants(tx, number, patch.participantIds);
    }
    await tellParticipants(tx, number);
    if (patch.links) await replaceLinks(tx, number, patch.links);
    await audit(tx, actor, 'metadata', 'decision', number, raw);
  });
}

export const REDACTABLE = [
  'title',
  'choice',
  'rationale',
  'before',
  'options',
  'premises',
  'sources',
  'decidedByName',
] as const;
export type RedactableField = (typeof REDACTABLE)[number];

const HIDDEN = '[ocultado]';
const BLANK: Record<RedactableField, unknown> = {
  title: HIDDEN,
  choice: null,
  rationale: null,
  before: null,
  options: [],
  premises: [],
  sources: [],
  decidedByName: null,
};

/** Reasons given when contesting, refusing or revoking. They belong to the whole decision. */
async function redactReasons(tx: Db, number: number): Promise<void> {
  await tx.execute(sql`update responses set reason = ${HIDDEN} where reason is not null
    and revision_id in (select id from revisions where decision_id = ${number})`);
  await tx.execute(sql`update retirements set
      reason = case when reason is null then null else ${HIDDEN} end,
      resolved_reason = case when resolved_reason is null then null else ${HIDDEN} end
    where decision_id = ${number} or successor_id = ${number}`);
}

export async function redactRevision(
  db: Db,
  actor: Actor,
  target: {
    revisionId: number;
    fields: RedactableField[];
    /** Every version of the decision, not only this one. */
    everywhere?: boolean;
    reasons?: boolean;
  },
  rawReason: string,
): Promise<void> {
  const { revisionId, fields, everywhere = false, reasons = false } = target;
  if (actor.role !== 'admin')
    throw new DomainError('forbidden', 'Só administradores ocultam texto');
  const reason = parse(reasonSchema, rawReason);
  await db.transaction(async (tx) => {
    const row = await revision(tx, revisionId);
    const blank = Object.fromEntries(fields.map((f) => [f, BLANK[f]]));
    await tx.execute(sql`select set_config('app.redacting', 'on', true)`);
    await tx
      .update(revisions)
      .set({
        ...blank,
        redactedAt: new Date(),
        redactedFields: sql`(select coalesce(jsonb_agg(distinct x), '[]') from jsonb_array_elements(
          ${revisions.redactedFields} || ${JSON.stringify(fields)}::jsonb) x)`,
        embedding: null,
        embeddingModel: null,
      })
      .where(everywhere ? eq(revisions.decisionId, row.decisionId) : eq(revisions.id, revisionId));
    if (reasons) await redactReasons(tx, row.decisionId);
    await tx.execute(sql`select set_config('app.redacting', 'off', true)`);
    await audit(tx, actor, 'redact', 'revision', revisionId, {
      fields: reasons ? [...fields, 'reasons'] : fields,
      everywhere,
      reason,
    });
  });
}
