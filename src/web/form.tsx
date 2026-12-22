import { type DraftInput, draftSchema, parse } from '../decisions/draft';
import type { DecisionSummary, DecisionView } from '../decisions/read';
import { DomainError } from '../decisions/types';
import type { Key } from '../i18n';
import type { Context, FeatureRef } from '../taxonomy';
import { Substance } from './decision';
import { Layout, type View } from './layout';
import { DecisionCard, Picker, RowMenu, Select, SetupArea } from './parts';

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

export function fromDecision(d: DecisionView): FormValues {
  const r = d.current;
  return {
    ...emptyForm(),
    base: String(r.id),
    feature: String(d.feature.id),
    title: r.title,
    choice: r.choice ?? '',
    rationale: r.rationale ?? '',
    before: r.before ?? '',
    options: r.options.map((o) => ({
      text: o.text,
      reason: o.reason ?? '',
      state: o.discarded ? 'discarded' : 'open',
    })),
    premises: r.premises,
    sources: r.sources.map((s) => ({ ...s, url: s.url ?? '' })),
    decidedPerson: r.decidedBy?.personId ? String(r.decidedBy.personId) : '',
    decidedName: r.decidedBy && !r.decidedBy.personId ? r.decidedBy.name : '',
    decidedOn: r.decidedOn?.date ?? '',
    decidedMonth: r.decidedOn?.precision === 'month',
    approvers: d.approvers.map((a) => String(a.person.id)),
    participants: d.participants.map((p) => String(p.person.id)),
    squad: d.squad ?? '',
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

type TextProps = {
  view: View;
  name: string;
  label: Key;
  value: string;
  hint?: Key;
  required?: boolean;
  long?: boolean;
  max?: number;
};

export function Text({ view, name, label, value, hint, required, long, max }: TextProps) {
  const shared = { name, required, maxlength: max ?? 10_000 };
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the field is inside, in one of two branches
    <label class="field">
      <span>{view.t(label)}</span>
      {long ? (
        <textarea {...shared} rows={3}>
          {value}
        </textarea>
      ) : (
        <input {...shared} value={value} />
      )}
      {hint && <small>{view.t(hint)}</small>}
    </label>
  );
}

export function PeopleBoxes(props: {
  view: View;
  name: string;
  label: Key;
  hint?: Key;
  people: Context['people'];
  chosen: string[];
}) {
  const { view, name, label, hint, people, chosen } = props;
  return (
    <fieldset>
      <legend>{view.t(label)}</legend>
      {hint && <small>{view.t(hint)}</small>}
      <div class="boxes">
        {people.map((p) => (
          <label class="box">
            <input
              type="checkbox"
              name={name}
              value={p.id}
              checked={chosen.includes(String(p.id))}
            />
            <span>{p.name}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Repeated fields. One blank row always waits; the script adds more. */
function Rows<T>(props: {
  view: View;
  label: Key;
  items: T[];
  blank: T;
  row: (item: T) => unknown;
}) {
  return (
    <fieldset data-rows>
      <legend>{props.view.t(props.label)}</legend>
      {[...props.items, props.blank].map((item) => (
        <div class="repeat">{props.row(item)}</div>
      ))}
      <button type="button" class="second" data-add hidden>
        {props.view.t('form.add')}
      </button>
    </fieldset>
  );
}

export function LinkRows({ view, links }: { view: View; links: FormValues['links'] }) {
  const { t } = view;
  return (
    <Rows
      view={view}
      label="form.links"
      items={links}
      blank={{ kind: 'pr', url: '' }}
      row={(l) => (
        <>
          <Select
            name="link_kind"
            label={t('form.kind')}
            value={l.kind}
            options={(['pr', 'card', 'doc'] as const).map((k) => ({
              value: k,
              label: t(`link.${k}`),
            }))}
          />
          <label class="field grow">
            <span>{t('form.url')}</span>
            <input type="url" name="link_url" value={l.url} maxlength={2000} />
          </label>
        </>
      )}
    />
  );
}

export const featureOptions = (context: Context) =>
  context.features.map((f) => ({ value: f.id, label: `${f.area} › ${f.name}` }));

export function DecisionForm(props: {
  view: View;
  title: Key;
  action: string;
  values: FormValues;
  context: Context;
  /** The decision as it is now: being replaced, or changed by someone meanwhile. */
  beside?: { d: DecisionView; heading: Key } | undefined;
  error?: string | undefined;
  similarFeatures?: FeatureRef[] | undefined;
  similar?: DecisionSummary[] | undefined;
}) {
  const {
    view,
    title,
    action,
    values: v,
    context,
    beside,
    error,
    similarFeatures,
    similar,
  } = props;
  const { t } = view;
  if (!context.areas.length && !error) {
    return (
      <Layout view={view} title={t(title)}>
        <h1>{t(title)}</h1>
        <SetupArea view={view} />
      </Layout>
    );
  }
  const any = t('form.none');
  const lists = [v.options, v.premises, v.sources, v.links];
  const extra = v.squad !== '' || lists.some((list) => list.length > 0);
  /** Typed text that came back without being saved. */
  const unsaved = Boolean(error || similar || similarFeatures);
  return (
    <Layout view={view} title={t(title)}>
      <h1>{t(title)}</h1>
      {error && (
        <p class="notice bad" role="alert">
          {error}
        </p>
      )}
      {similar && (
        <section class="panel" role="alert">
          <h2>{t('form.similar')}</h2>
          <p>{t('form.similarHint')}</p>
          <ul class="rows">
            {similar.map((d) => (
              <DecisionCard
                view={view}
                d={d}
                action={
                  d.status === 'in_force' && (
                    <a href={`/d/${d.number}/supersede`}>
                      {t('form.replaceThis', { n: d.number })}
                    </a>
                  )
                }
              />
            ))}
          </ul>
          <RowMenu view={view} />
        </section>
      )}
      {beside && (
        <section class="panel">
          <h2>
            {t(beside.heading)} <a href={`/d/${beside.d.number}`}>D-{beside.d.number}</a>
          </h2>
          <p>{beside.d.current.title}</p>
          <Substance view={view} d={beside.d} r={beside.d.current} />
        </section>
      )}
      <form
        class="sheet"
        method="post"
        action={action}
        data-guard
        data-unsaved={unsaved || undefined}
      >
        {v.base && <input type="hidden" name="base" value={v.base} />}
        {similar && <input type="hidden" name="checked" value="1" />}
        <Select
          name="feature"
          label={t('form.feature')}
          value={v.feature}
          empty={t('form.choose')}
          options={featureOptions(context)}
        />
        <details
          class="quick-feature"
          open={Boolean(v.newFeature) || (!context.features.length && context.areas.length > 0)}
        >
          <summary>{t('form.newFeature')}</summary>
          {similarFeatures && (
            <>
              <input type="hidden" name="feature_confirmed" value={v.newFeature} />
              <p class="notice warn" role="alert">
                {t('form.similarFeature', {
                  names: similarFeatures.map((f) => `${f.area} › ${f.name}`).join(', '),
                })}
              </p>
            </>
          )}
          <div class="repeat">
            <Select
              name="new_area"
              label={t('search.area')}
              value={v.newArea}
              options={context.areas.map((a) => ({ value: a.id, label: a.name }))}
            />
            <label class="field grow">
              <span>{t('form.featureName')}</span>
              <input name="new_feature" value={v.newFeature} maxlength={120} />
            </label>
          </div>
        </details>
        <Text view={view} name="title" label="form.title" value={v.title} required max={300} />
        <Text
          view={view}
          name="choice"
          label="form.choice"
          hint="form.choiceHint"
          value={v.choice}
          long
        />
        <Text
          view={view}
          name="rationale"
          label="form.rationale"
          hint="form.rationaleHint"
          value={v.rationale}
          long
        />
        <Text view={view} name="before" label="form.before" value={v.before} long />
        <PeopleBoxes
          view={view}
          name="approver"
          label="form.approvers"
          hint="form.approversHint"
          people={context.people}
          chosen={v.approvers}
        />
        <PeopleBoxes
          view={view}
          name="participant"
          label="form.participants"
          hint="form.participantsHint"
          people={context.people}
          chosen={v.participants}
        />
        <fieldset>
          <legend>{t('decision.decidedBy')}</legend>
          <div class="repeat">
            <Select
              name="decided_person"
              label={t('search.person')}
              value={v.decidedPerson}
              empty={any}
              options={context.people.map((p) => ({ value: p.id, label: p.name }))}
            />
            <label class="field grow">
              <span>{t('form.decidedName')}</span>
              <input name="decided_name" value={v.decidedName} maxlength={200} />
            </label>
            <label class="field">
              <span>{t('form.decidedOn')}</span>
              <input type="date" name="decided_on" value={v.decidedOn} />
            </label>
            <label class="box">
              <input type="checkbox" name="decided_month" value="1" checked={v.decidedMonth} />
              <span>{t('form.onlyMonth')}</span>
            </label>
          </div>
        </fieldset>
        <details class="more" open={extra}>
          <summary>
            {t('form.more')} <small>{t('form.moreHint')}</small>
          </summary>
          <div class="sheet">
            <Rows
              view={view}
              label="form.options"
              items={v.options}
              blank={{ text: '', reason: '', state: v.base && !v.choice ? 'open' : 'discarded' }}
              row={(o) => (
                <>
                  <label class="field grow">
                    <span>{t('form.option')}</span>
                    <input name="option_text" value={o.text} maxlength={2000} />
                  </label>
                  <label class="field grow">
                    <span>{t('form.optionReason')}</span>
                    <input name="option_reason" value={o.reason} maxlength={2000} />
                  </label>
                  <Select
                    name="option_state"
                    label={t('search.status')}
                    value={o.state}
                    options={[
                      { value: 'discarded', label: t('decision.discarded') },
                      { value: 'open', label: t('decision.considered') },
                    ]}
                  />
                </>
              )}
            />
            <Rows
              view={view}
              label="form.premises"
              items={v.premises}
              blank=""
              row={(p) => (
                <label class="field grow">
                  <span>{t('decision.premises')}</span>
                  <input name="premise" value={p} maxlength={1000} />
                </label>
              )}
            />
            <Rows
              view={view}
              label="form.sources"
              items={v.sources}
              blank={{ kind: 'meeting', url: '', excerpt: '' }}
              row={(s) => (
                <>
                  <Select
                    name="source_kind"
                    label={t('form.kind')}
                    value={s.kind}
                    options={(['meeting', 'chat', 'doc', 'card', 'other'] as const).map((k) => ({
                      value: k,
                      label: t(`source.${k}`),
                    }))}
                  />
                  <label class="field grow">
                    <span>{t('form.url')}</span>
                    <input type="url" name="source_url" value={s.url} maxlength={2000} />
                  </label>
                  <label class="field whole">
                    <span>{t('form.excerpt')}</span>
                    <textarea name="source_excerpt" rows={2} maxlength={2000}>
                      {s.excerpt}
                    </textarea>
                  </label>
                </>
              )}
            />
            <Text view={view} name="squad" label="decision.squad" value={v.squad} max={100} />
            <LinkRows view={view} links={v.links} />
          </div>
        </details>
        <div class="submit">
          <button type="submit">{t(similar ? 'form.saveAnyway' : 'form.save')}</button>
        </div>
      </form>
      <Picker view={view} />
      <dialog id="leave" class="pop" aria-labelledby="leave-title">
        <h2 id="leave-title">{t('leave.title')}</h2>
        <p>{t('leave.hint')}</p>
        <div class="submit">
          <button type="button" data-leave="save">
            {t('leave.save')}
          </button>
          <button type="button" class="second" data-leave="stay">
            {t('leave.stay')}
          </button>
          <button type="button" class="danger" data-leave="go">
            {t('leave.go')}
          </button>
        </div>
      </dialog>
    </Layout>
  );
}

/** The id chosen in a select, or an error that names the field. */
export function chosen(value: string, field: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new DomainError('invalid', `${field}: required`);
  return id;
}
