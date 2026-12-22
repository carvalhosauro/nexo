import type { DecisionSummary } from '../decisions/read';
import type { Match } from '../decisions/search';
import type { Status } from '../decisions/types';
import type { Context } from '../taxonomy';
import { Icon } from './icon';
import { Layout, STATUSES, type View } from './layout';
import { DecisionCard, Picker, RowMenu, Select, SetupArea } from './parts';

export type Filters = {
  q: string;
  area?: number | undefined;
  feature?: number | undefined;
  status?: Status | undefined;
  person?: number | undefined;
};

export function SearchPage(props: {
  view: View;
  filters: Filters;
  context: Context;
  found: (DecisionSummary & { match: Match })[];
}) {
  const { view, filters, context, found } = props;
  const { t } = view;
  const filtered = [filters.area, filters.feature, filters.status, filters.person].filter(
    Boolean,
  ).length;
  const asked = filtered || filters.q !== '';
  const any = t('search.any');
  return (
    <Layout view={view} title={t('search.title')}>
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
        </form>
      </search>
      <Picker view={view} />
      {found.length > 0 ? (
        <section>
          <h2 class="list-heading">
            {t(asked ? 'search.results' : 'search.recent')} <span>{found.length}</span>
          </h2>
          <ul class="rows">
            {found.map((d) => (
              <DecisionCard
                view={view}
                d={d}
                note={d.match === 'meaning' ? t('search.byMeaning') : undefined}
              />
            ))}
          </ul>
          <RowMenu view={view} />
        </section>
      ) : !context.areas.length ? (
        <SetupArea view={view} />
      ) : (
        <section class="empty">
          <Icon name={asked ? 'search' : 'decisions'} />
          <h2>{t(asked ? 'search.none' : 'search.first')}</h2>
          <p>{t(asked ? 'search.noneHint' : 'search.firstHint')}</p>
          <a
            class="button"
            href={`/new?title=${encodeURIComponent(filters.q)}${filters.feature ? `&feature=${filters.feature}` : ''}`}
          >
            <Icon name="new" />
            {t('search.record')}
          </a>
        </section>
      )}
    </Layout>
  );
}
