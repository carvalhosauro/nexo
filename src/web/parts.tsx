import type { DecisionSummary } from '../decisions/lists';
import type { Status } from '../decisions/types';
import { Icon } from './icon';
import type { View } from './layout';

export function SetupArea({ view }: { view: View }) {
  const admin = view.person?.role === 'admin';
  return (
    <section class="empty">
      <Icon name="decisions" />
      <h2>{view.t('search.first')}</h2>
      <p>{view.t(admin ? 'search.setup' : 'search.askAdmin')}</p>
      {admin && (
        <a class="button" href="/admin/areas">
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

/** One line of a list of decisions. */
export function DecisionCard({
  view,
  d,
  note,
  action,
}: {
  view: View;
  d: DecisionSummary;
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

/** A button and the small dialog it opens over the page: a bottom sheet at phone width. */
export function Pop(props: {
  view: View;
  id: string;
  label: string;
  danger?: boolean;
  children?: unknown;
}) {
  const { view, id, label, danger, children } = props;
  return (
    <>
      <button type="button" class={danger ? 'danger' : 'second'} popovertarget={id}>
        {label}
      </button>
      <div popover="auto" id={id} class="pop" role="dialog" aria-label={label}>
        <div class="pop-head">
          <h2>{label}</h2>
          <button type="button" class="plain" popovertarget={id} popovertargetaction="hide">
            {view.t('form.close')}
          </button>
        </div>
        {children}
      </div>
    </>
  );
}
