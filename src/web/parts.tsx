import { dayOf } from '../dates';
import type { FeatureCoverage, Health } from '../decisions/coverage';
import type { DecisionSummary } from '../decisions/lists';
import type { CardDetails } from '../decisions/stats';
import type { Status } from '../decisions/types';
import { Faces } from './avatar';
import { Icon } from './icon';
import { may, type View } from './layout';

export function SetupArea({ view }: { view: View }) {
  const admin = may(view, 'manager');
  return (
    <section class="empty">
      <Icon name="decisions" />
      <h2>{view.t('search.first')}</h2>
      <p>{view.t(admin ? 'search.setup' : 'search.askAdmin')}</p>
      {admin && (
        <a class="button" href="/features#new-area">
          {view.t('search.addArea')} <Icon name="arrow" />
        </a>
      )}
    </section>
  );
}

export function StatusBadge({ view, status }: { view: View; status: Status }) {
  return (
    <span class={`status ${status}`}>
      <Icon name={status} />
      {view.t(`status.${status}`)}
    </span>
  );
}

export const HEALTH_ICONS = {
  disputed: 'contested',
  incomplete: 'awaiting',
  recorded: 'in_force',
  empty: 'open',
} as const;

export function HealthBadge({ view, health }: { view: View; health: Health }) {
  return (
    <span class={`status health-${health}`}>
      <Icon name={HEALTH_ICONS[health]} />
      {view.t(`health.${health}`)}
    </span>
  );
}

type Activity = NonNullable<FeatureCoverage['activity']>;

export const ActivityNote = ({ view, activity }: { view: View; activity: Activity }) => (
  <span class={`activity ${activity}`}>
    <Icon name={activity === 'idle' ? 'history' : 'contested'} />
    {view.t(`activity.${activity}`)}
  </span>
);

/** One line of a list of decisions. */
export function DecisionCard({
  view,
  d,
  note,
  action,
  card,
}: {
  view: View;
  d: DecisionSummary;
  card?: CardDetails | undefined;
  note?: string | undefined;
  action?: unknown;
}) {
  return (
    <li class="row decision-row">
      <div class="row-head">
        <span class="number">D-{d.number}</span>
        <a class="row-title" href={`/d/${d.number}`}>
          {d.title}
        </a>
        <StatusBadge view={view} status={d.status} />
        <button
          type="button"
          class="row-actions"
          data-tip={view.t('row.actions', { n: d.number })}
          aria-label={view.t('row.actions', { n: d.number })}
          aria-expanded="false"
          aria-controls="row-menu"
          hidden
        >
          <Icon name="more" />
        </button>
      </div>
      {d.choice && <p class="row-choice">{d.choice}</p>}
      <p class="meta">
        <a class="feature-link" href={`/f/${d.featureId}`}>
          <Icon name="feature" />
          {d.area} › {d.feature}
        </a>
        {d.currentNumber !== d.number && (
          <span>
            {view.t('feature.replacedBy')} <a href={`/d/${d.currentNumber}`}>D-{d.currentNumber}</a>
          </span>
        )}
        {note && <span>{note}</span>}
        {action}
        {card && (
          <span class="card-end">
            <time datetime={card.date}>{calendar(view, card.date, card.precision)}</time>
            <Faces view={view} people={card.people} />
          </span>
        )}
      </p>
    </li>
  );
}

export function RowMenu({ view }: { view: View }) {
  const { t } = view;
  return (
    <div class="floating" id="row-menu" popover="auto" hidden>
      <button type="button" data-success={t('row.copied')} data-error={t('row.copyFailed')}>
        <Icon name="link" /> {t('row.copy')}
      </button>
      <a href={view.path} data-history>
        <Icon name="history" /> {t('decision.history')}
      </a>
      <a href={view.path} target="_blank" rel="noopener">
        <Icon name="external" /> {t('row.open')}
      </a>
    </div>
  );
}

/** A shared search field and list, independent of the page's native forms. */
export function Picker({ view, decisions = false }: { view: View; decisions?: boolean }) {
  const { t } = view;
  return (
    <div
      id="picker"
      class={decisions ? 'floating switcher' : 'floating'}
      popover="auto"
      hidden
      data-empty={t(decisions ? 'search.none' : 'picker.empty')}
      data-create={t('picker.create', { name: '{name}' })}
      data-new={t('picker.new')}
      data-loading={t('switch.loading')}
      data-error={t('switch.error')}
    >
      <div class="picker-search">
        <Icon name="search" />
        <input
          role="combobox"
          aria-label={t(decisions ? 'switch.title' : 'nav.search')}
          aria-expanded="false"
          aria-controls="picker-list"
          aria-autocomplete="list"
          placeholder={t(decisions ? 'switch.find' : 'picker.search')}
          autocomplete="off"
        />
        <kbd>Esc</kbd>
      </div>
      <div
        id="picker-list"
        role="listbox"
        aria-label={t(decisions ? 'switch.title' : 'search.results')}
      />
      <p role="status" hidden />
      <template>
        {/* biome-ignore lint/a11y/useFocusableInteractive: The input owns focus via aria-activedescendant. */}
        <div role="option" aria-selected="false">
          <Icon name="new" />
          <span>
            <strong />
            <small />
          </span>
          <Icon name="check" />
        </div>
        <Icon name="down" />
      </template>
    </div>
  );
}

/** Text as people typed it, keeping their line breaks. */
export const Prose = ({ children }: { children: string }) => <div class="prose">{children}</div>;

/** A link only when the address is a web one. */
export function SafeLink({ url, children }: { url: string | null; children?: unknown }) {
  const shown = <>{children ?? url}</>;
  if (!url || !/^https?:\/\//i.test(url)) return shown;
  return (
    <a href={url} rel="noreferrer noopener" target="_blank">
      {shown}
    </a>
  );
}

export function day(view: View, date: Date): string {
  return new Intl.DateTimeFormat(view.lang, {
    dateStyle: 'medium',
    timeZone: view.timezone,
  }).format(date);
}

/** A calendar date typed by someone: no time zone applies. */
export function calendar(view: View, date: string, precision: 'day' | 'month'): string {
  const options: Intl.DateTimeFormatOptions =
    precision === 'month' ? { month: 'long', year: 'numeric' } : { dateStyle: 'medium' };
  return new Intl.DateTimeFormat(view.lang, { ...options, timeZone: 'UTC' }).format(
    new Date(`${date}T12:00:00Z`),
  );
}

/** How long ago a calendar date was, in the largest unit that fits: "há 8 meses". */
export function ago(view: View, date: string, now: Date): string {
  const today = dayOf(now, view.timezone);
  const [y = 0, m = 0, d = 0] = today.split('-').map(Number);
  const [year = 0, month = 0, dayOfMonth = 0] = date.split('-').map(Number);
  const months = (y - year) * 12 + m - month - (d < dayOfMonth ? 1 : 0);
  if (months < 1) {
    const days = Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
    return new Intl.RelativeTimeFormat(view.lang, { numeric: 'auto' }).format(days, 'day');
  }
  const relative = new Intl.RelativeTimeFormat(view.lang);
  return months < 12
    ? relative.format(-months, 'month')
    : relative.format(-Math.floor(months / 12), 'year');
}

export function LastDecision({ view, date, now }: { view: View; date: string; now: Date }) {
  return (
    <time datetime={date} title={calendar(view, date, 'day')}>
      {view.t('features.last', { ago: ago(view, date, now) })}
    </time>
  );
}

export function Select({
  name,
  label,
  value,
  options,
  empty,
}: {
  name: string;
  label: string;
  value?: string | number | undefined;
  options: { value: string | number; label: string }[];
  empty?: string;
}) {
  return (
    <label class="field">
      <span>{label}</span>
      <select name={name}>
        {empty !== undefined && <option value="">{empty}</option>}
        {options.map((o) => (
          <option value={o.value} selected={String(o.value) === String(value ?? '')}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** What the last action did. It leaves on its own. */
export const Flash = ({ view }: { view: View }) =>
  view.done && (
    <p class="toast" role="status">
      {view.t(view.done)}
    </p>
  );

type DialogProps = { view: View; id: string; label: string; children?: unknown };

/** A small dialog over the page: a bottom sheet at phone width. */
export const Dialog = ({ view, id, label, children }: DialogProps) => (
  <div popover="auto" id={id} class="pop" role="dialog" aria-label={label}>
    <div class="pop-head">
      <h2>{label}</h2>
      <button type="button" class="plain" popovertarget={id} popovertargetaction="hide">
        {view.t('form.close')}
      </button>
    </div>
    {children}
  </div>
);

/** A button and the dialog it opens. */
export function Pop({
  trigger,
  ...dialog
}: DialogProps & {
  /** What the button shows, when it is not the label. */
  trigger?: unknown;
}) {
  const { id, label } = dialog;
  return (
    <>
      <button
        type="button"
        class="second"
        popovertarget={id}
        aria-label={trigger ? label : undefined}
      >
        {trigger ?? label}
      </button>
      <Dialog {...dialog} />
    </>
  );
}

/** The actions that do not fit beside the main one. */
export const Menu = ({ label, children }: { label: string; children?: unknown }) => (
  <details class="menu">
    <summary aria-label={label} title={label}>
      <Icon name="more" />
    </summary>
    <div class="menu-options">{children}</div>
  </details>
);

/** A text to take elsewhere. Without scripts it can still be selected. */
export const Copy = ({ view: { t }, text }: { view: View; text: string }) => (
  <div class="copy">
    <pre>{text}</pre>
    <button
      type="button"
      class="second"
      data-copy
      data-success={t('copy.copied')}
      data-error={t('row.copyFailed')}
      hidden
    >
      {t('copy.copy')}
    </button>
  </div>
);
