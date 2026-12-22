import { type DraftInput, draftSchema, parse } from '../decisions/draft';
import type { DecisionView, RevisionView } from '../decisions/read';
import { DomainError } from '../decisions/types';

/** The form exactly as typed, so nothing is lost when it comes back. */
export type FormValues = {
  base: string;
  feature: string;
  newFeature: string;
  newArea: string;
  title: string;
  choice: string;
  rationale: string;
  before: string;
  options: { text: string; reason: string; state: string }[];
  premises: string[];
  sources: { kind: string; url: string; excerpt: string }[];
  decidedPerson: string;
  decidedName: string;
  decidedOn: string;
  decidedMonth: boolean;
  approvers: string[];
  participants: string[];
  squad: string;
  links: { kind: string; url: string }[];
};

const all = (form: FormData, name: string) => form.getAll(name).map(String);
const one = (form: FormData, name: string) => String(form.get(name) ?? '');

export const readLinks = (form: FormData) =>
  all(form, 'link_url')
    .map((url, i) => ({ url: url.trim(), kind: all(form, 'link_kind')[i] ?? '' }))
    .filter((l) => l.url);

export function readForm(form: FormData): FormValues {
  const reasons = all(form, 'option_reason');
  const states = all(form, 'option_state');
  const urls = all(form, 'source_url');
  const kinds = all(form, 'source_kind');
  return {
    base: one(form, 'base'),
    feature: one(form, 'feature'),
    newFeature: one(form, 'new_feature').trim(),
    newArea: one(form, 'new_area'),
    title: one(form, 'title'),
    choice: one(form, 'choice'),
    rationale: one(form, 'rationale'),
    before: one(form, 'before'),
    options: all(form, 'option_text')
      .map((text, i) => ({ text, reason: reasons[i] ?? '', state: states[i] ?? 'discarded' }))
      .filter((o) => o.text.trim() || o.reason.trim()),
    premises: all(form, 'premise').filter((p) => p.trim()),
    sources: all(form, 'source_excerpt')
      .map((excerpt, i) => ({ excerpt, url: urls[i] ?? '', kind: kinds[i] ?? 'other' }))
      .filter((s) => s.excerpt.trim() || s.url.trim()),
    decidedPerson: one(form, 'decided_person'),
    decidedName: one(form, 'decided_name'),
    decidedOn: one(form, 'decided_on'),
    decidedMonth: form.has('decided_month'),
    approvers: all(form, 'approver'),
    participants: all(form, 'participant'),
    squad: one(form, 'squad'),
    links: readLinks(form),
  };
}

const orNull = (s: string) => s.trim() || null;

/** Checks everything but the feature, which may not exist yet. */
export function toDraft(v: FormValues, featureId: number): DraftInput {
  return parse(draftSchema, {
    featureId,
    title: v.title,
    choice: orNull(v.choice),
    rationale: orNull(v.rationale),
    before: orNull(v.before),
    options: v.options.map((o) => ({
      text: o.text,
      reason: orNull(o.reason),
      discarded: o.state !== 'open',
    })),
    premises: v.premises,
    sources: v.sources.map((s) => ({ ...s, url: orNull(s.url) })),
    decidedBy: v.decidedPerson
      ? { personId: Number(v.decidedPerson) }
      : orNull(v.decidedName) && { name: v.decidedName },
    decidedOn: v.decidedOn
      ? { date: v.decidedOn, precision: v.decidedMonth ? 'month' : 'day' }
      : null,
    approverIds: v.approvers.map(Number),
    participantIds: v.participants.map(Number),
    squad: orNull(v.squad),
    links: v.links,
  });
}

export function emptyForm(over: Partial<FormValues> = {}): FormValues {
  return { ...readForm(new FormData()), ...over };
}

/** Someone from the list, or a name typed for someone outside it. */
function decider(by: RevisionView['decidedBy']) {
  if (!by) return { decidedPerson: '', decidedName: '' };
  const { personId, name } = by;
  return personId
    ? { decidedPerson: String(personId), decidedName: '' }
    : { decidedPerson: '', decidedName: name };
}

const typed = (s: string | null) => s ?? '';

export function fromDecision(d: DecisionView): FormValues {
  const r = d.current;
  return {
    ...emptyForm(),
    base: String(r.id),
    feature: String(d.feature.id),
    title: r.title,
    choice: typed(r.choice),
    rationale: typed(r.rationale),
    before: typed(r.before),
    options: r.options.map((o) => ({
      text: o.text,
      reason: typed(o.reason),
      state: o.discarded ? 'discarded' : 'open',
    })),
    premises: r.premises,
    sources: r.sources.map((s) => ({ ...s, url: typed(s.url) })),
    ...decider(r.decidedBy),
    decidedOn: r.decidedOn?.date ?? '',
    decidedMonth: r.decidedOn?.precision === 'month',
    approvers: d.approvers.map((a) => String(a.person.id)),
    participants: d.participants.map((p) => String(p.person.id)),
    squad: typed(d.squad),
    links: d.links,
  };
}

/** Starts a replacement: same place and people, new content. */
export function toReplace(d: DecisionView): FormValues {
  const { feature, title, approvers, participants, squad } = fromDecision(d);
  return emptyForm({
    feature,
    title,
    approvers,
    participants,
    squad,
    before: d.current.choice ?? '',
  });
}

/** The id chosen in a select, or an error that names the field. */
export function chosen(value: string, field: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new DomainError('invalid', `${field}: required`);
  return id;
}
