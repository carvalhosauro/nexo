import { dayOf } from '../dates';
import type { DecisionSummary } from '../decisions/lists';
import type { DecisionView } from '../decisions/read';
import type { Key } from '../i18n';
import type { Context, FeatureRef } from '../taxonomy';
import { Substance } from './decision';
import { featureOptions, LinkRows, PeopleBoxes, Rows, Text } from './fields';
import type { FormValues } from './form-values';
import { Layout, type View } from './layout';
import { DecisionCard, Picker, RowMenu, Select, SetupArea } from './parts';

type Part = { view: View; values: FormValues };
/** The decision as it is now: being replaced, or changed by someone meanwhile. */
type BesideProps = { d: DecisionView; heading: Key };

function Similar({ view, similar }: { view: View; similar: DecisionSummary[] }) {
  const { t } = view;
  return (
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
                <a href={`/d/${d.number}/supersede`}>{t('form.replaceThis', { n: d.number })}</a>
              )
            }
          />
        ))}
      </ul>
      <RowMenu view={view} />
    </section>
  );
}

function Beside({ view, d, heading }: BesideProps & { view: View }) {
  return (
    <section class="panel">
      <h2>
        {view.t(heading)} <a href={`/d/${d.number}`}>D-{d.number}</a>
      </h2>
      <p>{d.current.title}</p>
      <Substance view={view} d={d} r={d.current} />
    </section>
  );
}

function NewFeature(props: Part & { context: Context; similar: FeatureRef[] | undefined }) {
  const { view, values: v, context, similar } = props;
  const { t } = view;
  return (
    <details
      class="quick-feature"
      open={Boolean(v.newFeature) || (!context.features.length && context.areas.length > 0)}
    >
      <summary>{t('form.newFeature')}</summary>
      {similar && (
        <>
          <input type="hidden" name="feature_confirmed" value={v.newFeature} />
          <p class="notice warn" role="alert">
            {t('form.similarFeature', {
              names: similar.map((f) => `${f.area} › ${f.name}`).join(', '),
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
  );
}

function DecidedBy({ view, values: v, people }: Part & { people: Context['people'] }) {
  const { t } = view;
  return (
    <fieldset>
      <legend>{t('decision.decidedBy')}</legend>
      <div class="repeat">
        <Select
          name="decided_person"
          label={t('search.person')}
          value={v.decidedPerson}
          empty={t('form.none')}
          options={people.map((p) => ({ value: p.id, label: p.name }))}
        />
        <label class="field grow">
          <span>{t('form.decidedName')}</span>
          <input name="decided_name" value={v.decidedName} maxlength={200} />
        </label>
        <label class="field">
          <span>{t('form.decidedOn')}</span>
          <input
            type="date"
            name="decided_on"
            value={v.decidedOn}
            max={dayOf(new Date(), view.timezone)}
          />
        </label>
        <label class="box">
          <input type="checkbox" name="decided_month" value="1" checked={v.decidedMonth} />
          <span>{t('form.onlyMonth')}</span>
        </label>
      </div>
    </fieldset>
  );
}

function Extras({ view, values: v }: Part) {
  const { t } = view;
  const lists = [v.options, v.premises, v.sources, v.links];
  const extra = v.squad !== '' || lists.some((list) => list.length > 0);
  return (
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
  );
}

const LeaveDialog = ({ view: { t } }: { view: View }) => (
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
);

type FormProps = {
  view: View;
  title: Key;
  action: string;
  values: FormValues;
  context: Context;
  beside?: BesideProps | undefined;
  error?: string | undefined;
  similarFeatures?: FeatureRef[] | undefined;
  similar?: DecisionSummary[] | undefined;
};

/** A decision needs an area to live in, so without one the page offers to create it. */
export function DecisionForm(props: FormProps) {
  const { view, title, context, error } = props;
  if (context.areas.length || error) return <Sheet {...props} />;
  return (
    <Layout view={view} title={view.t(title)}>
      <h1>{view.t(title)}</h1>
      <SetupArea view={view} />
    </Layout>
  );
}

function Sheet(props: FormProps) {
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
      {similar && <Similar view={view} similar={similar} />}
      {beside && <Beside view={view} {...beside} />}
      <form
        class="sheet"
        method="post"
        action={action}
        data-guard
        data-unsaved={unsaved || undefined}
      >
        {v.base && <input type="hidden" name="base" value={v.base} />}
        {similar && <input type="hidden" name="checked" value="1" />}
        <section class="group">
          <h2>{t('form.what')}</h2>
          <Select
            name="feature"
            label={t('form.feature')}
            value={v.feature}
            empty={t('form.choose')}
            options={featureOptions(context)}
          />
          <NewFeature view={view} values={v} context={context} similar={similarFeatures} />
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
        </section>
        <section class="group">
          <h2>{t('form.who')}</h2>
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
          <DecidedBy view={view} values={v} people={context.people} />
        </section>
        <Extras view={view} values={v} />
        <div class="submit">
          <button type="submit">{t(similar ? 'form.saveAnyway' : 'form.save')}</button>
        </div>
      </form>
      <Picker view={view} />
      <LeaveDialog view={view} />
    </Layout>
  );
}
