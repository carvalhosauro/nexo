import { asc, getTableColumns } from 'drizzle-orm';
import type { Db } from './db/client';
import * as s from './db/schema';
import { exportDates, markdownOf, pathOf } from './export-markdown';
import type { Lang } from './i18n';

/** Everything the server knows about decisions. Chat accounts, sessions and vectors stay out. */
async function readAll(db: Db) {
  return db.transaction(
    async (tx) => {
      const people = await tx
        .select({
          id: s.people.id,
          name: s.people.name,
          email: s.people.email,
          role: s.people.role,
          active: s.people.active,
        })
        .from(s.people)
        .orderBy(asc(s.people.id));
      const {
        search: _,
        embedding: __,
        embeddingModel: ___,
        ...columns
      } = getTableColumns(s.revisions);
      const revisions = await tx.select(columns).from(s.revisions).orderBy(asc(s.revisions.id));
      const responses = await tx.select().from(s.responses).orderBy(asc(s.responses.id));
      const approvers = await tx.select().from(s.approvers).orderBy(asc(s.approvers.personId));
      const participants = await tx
        .select()
        .from(s.participants)
        .orderBy(asc(s.participants.personId));
      const externalLinks = await tx.select().from(s.externalLinks);
      const decisions = await tx.select().from(s.decisions).orderBy(asc(s.decisions.id));
      const aliases = await tx.select().from(s.featureAliases);
      const features = await tx.select().from(s.features).orderBy(asc(s.features.id));
      return {
        format: 1 as const,
        exportedAt: new Date().toISOString(),
        people,
        areas: await tx.select().from(s.areas).orderBy(asc(s.areas.id)),
        features: features.map((f) => ({
          ...f,
          aliases: aliases.filter((a) => a.featureId === f.id).map((a) => a.name),
        })),
        decisions: decisions.map(({ id, ...d }) => ({
          number: id,
          ...d,
          approverIds: approvers.filter((a) => a.decisionId === id).map((a) => a.personId),
          participantIds: participants.filter((p) => p.decisionId === id).map((p) => p.personId),
          links: externalLinks
            .filter((l) => l.decisionId === id)
            .map(({ kind, url }) => ({ kind, url })),
          revisions: revisions
            .filter((r) => r.decisionId === id)
            .map((r) => ({ ...r, responses: responses.filter((x) => x.revisionId === r.id) })),
        })),
        retirements: await tx.select().from(s.retirements).orderBy(asc(s.retirements.id)),
        relations: await tx.select().from(s.decisionLinks),
      };
    },
    // One moment in time, even if someone approves meanwhile.
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}

export type ExportFile = Awaited<ReturnType<typeof readAll>>;

export async function exportAll(
  db: Db,
  lang: Lang = 'pt-BR',
): Promise<{ json: ExportFile; markdown: { path: string; body: string }[] }> {
  const json = await readAll(db);
  const day = exportDates(lang);
  return {
    json,
    markdown: json.decisions.map((d) => ({
      path: pathOf(d),
      body: markdownOf(d, json, lang, day),
    })),
  };
}
