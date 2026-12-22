import { eq, sql } from 'drizzle-orm';
import { audit } from '../audit';
import type { Db } from '../db/client';
import { revisions } from '../db/schema';
import { parse, reasonSchema } from './draft';
import { revision } from './records';
import { type Actor, DomainError } from './types';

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
    await audit(tx, actor, 'redact', ['revision', revisionId], {
      fields: reasons ? [...fields, 'reasons'] : fields,
      everywhere,
      reason,
    });
  });
}
