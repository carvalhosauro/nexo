import type { ExportFile } from './export';
import { type Key, type Lang, t } from './i18n';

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

export const pathOf = (d: Decision) =>
  `decisoes/D-${d.number}-${slug(d.revisions.at(-1)?.title ?? '')}.md`;

export function exportDates(lang: Lang) {
  const options = {
    timeZone: 'UTC',
    year: 'numeric',
    month: lang === 'en' ? 'short' : '2-digit',
  } as const;
  const month = new Intl.DateTimeFormat(lang, options);
  const full = new Intl.DateTimeFormat(lang, { ...options, day: '2-digit' });
  return (iso: string, monthOnly = false) => (monthOnly ? month : full).format(new Date(iso));
}

type Words = {
  say: (key: Key, vars?: Record<string, string | number>) => string;
  day: ReturnType<typeof exportDates>;
  nameOf: (id: number | null) => string;
};

const section = ({ say }: Words, key: Key, lines: string[]) =>
  lines.length ? ['', `### ${say(key)}`, '', ...lines] : [];

/** One text of a version, saying so when an administrator hid it. */
function textOf({ say }: Words, r: Revision, field: 'choice' | 'rationale' | 'before', empty = '') {
  return r[field] ?? (r.redactedFields.includes(field) ? `_${say('decision.redacted')}_` : empty);
}

function listOf(
  { say }: Words,
  r: Revision,
  field: 'options' | 'premises' | 'sources',
  items: string[],
) {
  if (r.redactedFields.includes(field) && !items.length) return [`_${say('decision.redacted')}_`];
  return items.map((x) => `- ${x}`);
}

function optionLine({ say }: Words, o: Revision['options'][number]): string {
  const state = say(o.discarded ? 'decision.discarded' : 'decision.considered');
  return `${state}: ${o.text}${o.reason ? ` (${o.reason})` : ''}`;
}

const sourceLine = ({ say }: Words, x: Revision['sources'][number]) =>
  [say(`source.${x.kind}`), x.url, x.excerpt && `"${x.excerpt}"`].filter(Boolean).join(' · ');

function answerLine({ say, day, nameOf }: Words, x: Revision['responses'][number]): string {
  const said = `- ${nameOf(x.personId)}: ${say(`export.${x.kind}`)}, ${day(x.createdAt.toISOString())}`;
  return x.reason ? `${said}. ${x.reason}` : said;
}

function origin({ say, day, nameOf }: Words, r: Revision): string {
  const none = say('form.none');
  const decided = r.decidedOn ? day(r.decidedOn, r.decidedPrecision === 'month') : none;
  const by = r.decidedByPerson ? nameOf(r.decidedByPerson) : (r.decidedByName ?? none);
  const recorded = `${say('decision.recorded')} ${nameOf(r.author)}, ${day(r.createdAt.toISOString())}`;
  return `${recorded}. ${say('decision.decidedBy')}: ${by}, ${decided}.`;
}

function versionOf(w: Words, r: Revision): string[] {
  const { say } = w;
  const before = textOf(w, r, 'before');
  const options = r.options.map((o) => optionLine(w, o));
  const sources = r.sources.map((x) => sourceLine(w, x));
  return [
    '',
    `## ${say('export.version', { n: r.n })}: ${r.title}`,
    '',
    origin(w, r),
    ...section(w, 'form.choice', [textOf(w, r, 'choice', say('decision.noChoice'))]),
    ...section(w, 'decision.why', [textOf(w, r, 'rationale', say('decision.whyPending'))]),
    ...section(w, 'decision.before', before ? [before] : []),
    ...section(w, 'form.options', listOf(w, r, 'options', options)),
    ...section(w, 'form.premises', listOf(w, r, 'premises', r.premises)),
    ...section(w, 'form.sources', listOf(w, r, 'sources', sources)),
    ...section(
      w,
      'export.answers',
      r.responses.map((x) => answerLine(w, x)),
    ),
  ];
}

/** Requests to replace or end this decision, and links to others. */
function relationsOf({ say }: Words, d: Decision, all: ExportFile): string[] {
  const refer = (n: number | null) => {
    const to = all.decisions.find((x) => x.number === n);
    const title = to?.revisions.find((r) => r.id === to.currentRevisionId)?.title;
    return to ? `[D-${n}: ${title}](${pathOf(to).split('/')[1]})` : `D-${n}`;
  };
  const relations = all.relations.filter((r) => r.fromId === d.number);
  const changes = all.retirements.filter(
    (r) => r.decisionId === d.number || r.successorId === d.number,
  );
  return [
    ...relations.map((r) => `- ${say(`export.${r.kind}`)}: ${refer(r.toId)}`),
    ...changes.map((r) => {
      const what =
        r.kind === 'revoke'
          ? say('export.revoke')
          : say('export.supersede', { old: refer(r.decisionId), new: refer(r.successorId) });
      const why = [r.reason, r.resolvedReason].filter(Boolean).join(' / ');
      return `- ${what} (${say(`export.${r.status}`)})${why ? `: ${why}` : ''}`;
    }),
  ];
}

export function markdownOf(d: Decision, all: ExportFile, lang: Lang, day: Words['day']): string {
  const say: Words['say'] = (key, vars) => t(lang, key, vars);
  const nameOf = (id: number | null) => all.people.find((p) => p.id === id)?.name ?? '?';
  const w: Words = { say, day, nameOf };
  const names = (ids: number[]) => ids.map(nameOf).join(', ') || say('decision.noneYet');
  const feature = all.features.find((f) => f.id === d.featureId);
  const area = all.areas.find((a) => a.id === feature?.areaId);
  const current = d.revisions.find((r) => r.id === d.currentRevisionId) ?? d.revisions.at(-1);
  return [
    `# D-${d.number}: ${current?.title}`,
    '',
    `- ${say('export.status')}: ${say(`status.${d.status}`)}`,
    `- ${say('form.feature')}: ${area?.name} › ${feature?.name}`,
    `- ${say('form.approvers')}: ${names(d.approverIds)}`,
    `- ${say('form.participants')}: ${names(d.participantIds)}`,
    ...d.links.map((l) => `- ${say(`link.${l.kind}`)}: ${l.url}`),
    ...relationsOf(w, d, all),
    ...[...d.revisions].reverse().flatMap((r) => versionOf(w, r)),
    '',
  ].join('\n');
}
