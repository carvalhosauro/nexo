import { asc, getTableColumns } from 'drizzle-orm';
import type { Db } from './db/client';
import * as s from './db/schema';
import { type Key, type Lang, t } from './i18n';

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
type Decision = ExportFile['decisions'][number];
type Revision = Decision['revisions'][number];

const slug = (title: string) =>
  title
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 60)
    .replace(/^-|-$/g, '') || 'sem-titulo';

const pathOf = (d: Decision) =>
  `decisoes/D-${d.number}-${slug(d.revisions.at(-1)?.title ?? '')}.md`;

function exportDates(lang: Lang) {
  const options = {
    timeZone: 'UTC',
    year: 'numeric',
    month: lang === 'en' ? 'short' : '2-digit',
  } as const;
  const month = new Intl.DateTimeFormat(lang, options);
  const full = new Intl.DateTimeFormat(lang, { ...options, day: '2-digit' });
  return (iso: string, monthOnly = false) => (monthOnly ? month : full).format(new Date(iso));
}

function markdownOf(
  d: Decision,
  all: ExportFile,
  lang: Lang,
  day: ReturnType<typeof exportDates>,
): string {
  const say = (key: Key, vars?: Record<string, string | number>) => t(lang, key, vars);
  const nameOf = (id: number | null) => all.people.find((p) => p.id === id)?.name ?? '?';
  const names = (ids: number[]) => ids.map(nameOf).join(', ') || say('decision.noneYet');
  const feature = all.features.find((f) => f.id === d.featureId);
  const area = all.areas.find((a) => a.id === feature?.areaId);
  const refer = (n: number | null) => {
    const to = all.decisions.find((x) => x.number === n);
    const title = to?.revisions.find((r) => r.id === to.currentRevisionId)?.title;
    return to ? `[D-${n}: ${title}](${pathOf(to).split('/')[1]})` : `D-${n}`;
  };

  const text = (r: Revision, field: 'choice' | 'rationale' | 'before', empty: string) =>
    r[field] ?? (r.redactedFields.includes(field) ? `_${say('decision.redacted')}_` : empty);
  const list = (r: Revision, field: 'options' | 'premises' | 'sources', items: string[]) =>
    r.redactedFields.includes(field) && !items.length
      ? [`_${say('decision.redacted')}_`]
      : items.map((x) => `- ${x}`);
  const section = (key: Key, lines: string[]) =>
    lines.length ? ['', `### ${say(key)}`, '', ...lines] : [];

  const version = (r: Revision) => {
    const decided = r.decidedOn
      ? day(r.decidedOn, r.decidedPrecision === 'month')
      : say('form.none');
    const by = r.decidedByPerson
      ? nameOf(r.decidedByPerson)
      : (r.decidedByName ?? say('form.none'));
    return [
      '',
      `## ${say('export.version', { n: r.n })}: ${r.title}`,
      '',
      `${say('decision.recorded')} ${nameOf(r.author)}, ${day(r.createdAt.toISOString())}. ` +
        `${say('decision.decidedBy')}: ${by}, ${decided}.`,
      ...section('form.choice', [text(r, 'choice', say('decision.noChoice'))]),
      ...section('decision.why', [text(r, 'rationale', say('decision.whyPending'))]),
      ...(r.before || r.redactedFields.includes('before')
        ? section('decision.before', [text(r, 'before', '')])
        : []),
      ...section(
        'form.options',
        list(
          r,
          'options',
          r.options.map(
            (o) =>
              `${say(o.discarded ? 'decision.discarded' : 'decision.considered')}: ${o.text}` +
              (o.reason ? ` (${o.reason})` : ''),
          ),
        ),
      ),
      ...section('form.premises', list(r, 'premises', r.premises)),
      ...section(
        'form.sources',
        list(
          r,
          'sources',
          r.sources.map((x) =>
            [say(`source.${x.kind}`), x.url, x.excerpt && `"${x.excerpt}"`]
              .filter(Boolean)
              .join(' · '),
          ),
        ),
      ),
      ...section(
        'export.answers',
        r.responses.map(
          (x) =>
            `- ${nameOf(x.personId)}: ${say(`export.${x.kind}`)}, ${day(x.createdAt.toISOString())}` +
            (x.reason ? `. ${x.reason}` : ''),
        ),
      ),
    ];
  };

  const current = d.revisions.find((r) => r.id === d.currentRevisionId) ?? d.revisions.at(-1);
  const changes = all.retirements.filter(
    (r) => r.decisionId === d.number || r.successorId === d.number,
  );
  const relations = all.relations.filter((r) => r.fromId === d.number);
  return [
    `# D-${d.number}: ${current?.title}`,
    '',
    `- ${say('export.status')}: ${say(`status.${d.status}`)}`,
    `- ${say('form.feature')}: ${area?.name} › ${feature?.name}`,
    `- ${say('form.approvers')}: ${names(d.approverIds)}`,
    `- ${say('form.participants')}: ${names(d.participantIds)}`,
    ...d.links.map((l) => `- ${say(`link.${l.kind}`)}: ${l.url}`),
    ...relations.map((r) => `- ${say(`export.${r.kind}`)}: ${refer(r.toId)}`),
    ...changes.map((r) => {
      const what =
        r.kind === 'revoke'
          ? say('export.revoke')
          : say('export.supersede', { old: refer(r.decisionId), new: refer(r.successorId) });
      const why = [r.reason, r.resolvedReason].filter(Boolean).join(' / ');
      return `- ${what} (${say(`export.${r.status}`)})${why ? `: ${why}` : ''}`;
    }),
    ...[...d.revisions].reverse().flatMap(version),
    '',
  ].join('\n');
}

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
