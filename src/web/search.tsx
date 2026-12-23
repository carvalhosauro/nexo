import type { DecisionSummary } from '../decisions/lists';
import type { Match } from '../decisions/search';
import type { CardDetails, MonthCount, StatusCounts } from '../decisions/stats';
import type { Status } from '../decisions/types';
import type { Context } from '../taxonomy';
import { MonthBars, StatusSplit } from './charts';
import { Icon } from './icon';
import { Layout, may, STATUSES, type View } from './layout';
import { DecisionCard, Picker, RowMenu, Select, SetupArea } from './parts';

export type Filters = {
  q: string;
  area?: number | undefined;
  feature?: number | undefined;
  status?: Status | undefined;
  person?: number | undefined;
};

type Found = (DecisionSummary & { match: Match })[];

const countOf = ({ area, feature, status, person }: Filters) =>
  [area, feature, status, person].filter(Boolean).length;

function FilterPanel({
  view,
  filters,
  context,
}: {
  view: View;
  filters: Filters;
  context: Context;
}) {
  const { t } = view;
  const filtered = countOf(filters);
  const any = t('search.any');
  return (
    <details class="filters" open={filtered > 0}>
      <summary>
        <Icon name="filter" />
        {t('search.filters')}
        {filtered > 0 && <span class="count">{filtered}</span>}
      </summary>
      <div class="filter-panel">
        <div class="filter-fields">
          <Select
            name="area"
            label={t('search.area')}
            value={filters.area}
            empty={any}
            options={context.areas.map((a) => ({ value: a.id, label: a.name }))}
          />
          <Select
            name="feature"
            label={t('search.feature')}
            value={filters.feature}
            empty={any}
            options={context.features.map((f) => ({
              value: f.id,
              label: `${f.area} › ${f.name}`,
            }))}
          />
          <Select
            name="status"
            label={t('search.status')}
            value={filters.status}
            empty={any}
            options={STATUSES.map((s) => ({ value: s, label: t(`status.${s}`) }))}
          />
          <Select
            name="person"
            label={t('search.person')}
            value={filters.person}
            empty={any}
            options={context.people.map((p) => ({ value: p.id, label: p.name }))}
          />
        </div>
        <div class="submit">
          <button type="submit">{t('search.apply')}</button>
          {filtered > 0 && (
            <a href={filters.q ? `/?q=${encodeURIComponent(filters.q)}` : '/'}>
              {t('search.clear')}
            </a>
          )}
        </div>
      </div>
    </details>
  );
}

function Nothing({ view, filters, asked }: { view: View; filters: Filters; asked: boolean }) {
  const { t } = view;
  const place = filters.feature ? `&feature=${filters.feature}` : '';
  return (
    <section class="empty">
      <Icon name={asked ? 'search' : 'decisions'} />
      <h2>{t(asked ? 'search.none' : 'search.first')}</h2>
      <p>{t(asked ? 'search.noneHint' : 'search.firstHint')}</p>
      {may(view, 'member') && (
        <a class="button" href={`/new?title=${encodeURIComponent(filters.q)}${place}`}>
          <Icon name="new" />
          {t('search.record')}
        </a>
      )}
    </section>
  );
}

type Cards = Map<number, CardDetails>;

function Results(props: { view: View; found: Found; asked: boolean; cards: Cards }) {
  const { view, found, asked, cards } = props;
  const { t } = view;
  return (
    <section>
      <h2 class="list-heading">
        {t(asked ? 'search.results' : 'search.recent')} <span>{found.length}</span>
      </h2>
      <ul class="rows">
        {found.map((d) => (
          <DecisionCard
            view={view}
            d={d}
            card={cards.get(d.number)}
            note={d.match === 'meaning' ? t('search.byMeaning') : undefined}
          />
        ))}
      </ul>
      <RowMenu view={view} />
    </section>
  );
}

export function SearchPage(props: {
  view: View;
  filters: Filters;
  context: Context;
  found: Found;
  cards: Cards;
  /** Only without a search: it is about everything. */
  numbers: { counts: StatusCounts; months: MonthCount[] } | null;
  starter?: unknown;
}) {
  const { view, filters, context, found, cards, numbers, starter } = props;
  const { t } = view;
  const asked = countOf(filters) > 0 || filters.q !== '';
  const list = () => {
    if (found.length) return <Results {...{ view, found, asked, cards }} />;
    if (!context.areas.length) return <SetupArea view={view} />;
    return <Nothing view={view} filters={filters} asked={asked} />;
  };
  return (
    <Layout view={view} title={t('search.title')}>
      {starter}
      <h1>{filters.status ? t(`status.${filters.status}`) : t('search.all')}</h1>
      <search>
        <form class="search" method="get" action="/">
          <div class="search-line">
            <input
              type="search"
              id="q"
              name="q"
              value={filters.q}
              placeholder={t('search.placeholder')}
              aria-label={t('search.label')}
              enterkeyhint="search"
            />
            <button type="submit" title={t('search.submit')} aria-label={t('search.submit')}>
              <Icon name="search" />
            </button>
          </div>
          <FilterPanel view={view} filters={filters} context={context} />
        </form>
      </search>
      <Picker view={view} />
      {numbers && (
        <div class="overview">
          <StatusSplit view={view} counts={numbers.counts} />
          <MonthBars view={view} months={numbers.months} />
        </div>
      )}
      {list()}
    </Layout>
  );
}
