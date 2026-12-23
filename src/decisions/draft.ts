import { z } from 'zod';
import { DomainError } from './types';

const text = (max: number) => z.string().trim().min(1).max(max);
const longText = text(10_000)
  .nullish()
  .transform((v) => v ?? null);
const httpUrl = z.url({ protocol: /^https?$/ }).max(2000);
const id = z.number().int().positive();
const ids = z
  .array(id)
  .max(50)
  .default([])
  .transform((v) => [...new Set(v)]);

export const linkSchema = z.object({ kind: z.enum(['pr', 'card', 'doc']), url: httpUrl });
export const personIds = ids;
export const rationaleSchema = text(10_000);
export const reasonSchema = text(2000);

export const draftSchema = z.object({
  featureId: id,
  title: text(300),
  choice: longText,
  rationale: longText,
  before: longText,
  options: z
    .array(
      z.object({
        text: text(2000),
        discarded: z.boolean(),
        reason: text(2000)
          .nullish()
          .transform((v) => v ?? null),
      }),
    )
    .max(20)
    .default([]),
  premises: z.array(text(1000)).max(20).default([]),
  sources: z
    .array(
      z.object({
        kind: z.enum(['meeting', 'chat', 'doc', 'card', 'other']),
        url: httpUrl.nullish().transform((v) => v ?? null),
        excerpt: text(2000),
      }),
    )
    .max(20)
    .default([]),
  decidedBy: z
    .union([z.object({ personId: id }), z.object({ name: text(200) })])
    .nullish()
    .transform((v) => v ?? null),
  decidedOn: z
    .object({
      // One day of slack: it may be tomorrow already where the person is.
      date: z.iso.date().refine((d) => Date.parse(d) <= Date.now() + 86_400_000, 'in the future'),
      precision: z.enum(['day', 'month']),
    })
    .nullish()
    .transform((v) => v ?? null),
  approverIds: ids,
  participantIds: ids,
  squad: text(100)
    .nullish()
    .transform((v) => v ?? null),
  links: z.array(linkSchema).max(30).default([]),
});

export type DraftInput = z.output<typeof draftSchema>;

/** Parses untrusted input, turning a schema failure into a readable domain error. */
export function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  throw new DomainError('invalid', `${issue?.path.join('.') || 'input'}: ${issue?.message}`);
}
