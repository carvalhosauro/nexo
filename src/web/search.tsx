import type { DecisionSummary } from '../decisions/read';
import type { Match } from '../decisions/search';
import type { Status } from '../decisions/types';
import type { Context } from '../taxonomy';
import { Layout, type View } from './layout';
import { DecisionCard, Select } from './parts';

export const STATUSES: Status[] = [
  'in_force',
  'awaiting',
  'open',
  'contested',
  'superseded',
  'revoked',
];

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
  const filtered = Boolean(filters.area || filters.feature || filters.status || filters.person);
  const asked = filtered || filters.q !== '';
  const any = t('search.any');
  return (
    <Layout view={view} title={t('search.title')}>
      <h1 class="visually-hidden">{t('search.title')}</h1>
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
            <button type="submit">{t('search.submit')}</button>
          </div>
          <details class="filters" open={filtered}>
            <summary>{t('search.filters')}</summary>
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
            {filtered && (
              <a href={filters.q ? `/?q=${encodeURIComponent(filters.q)}` : '/'}>
                {t('search.clear')}
              </a>
            )}
          </details>
        </form>
      </search>
      {found.length > 0 ? (
        <section>
          <h2>{t(asked ? 'search.results' : 'search.recent')}</h2>
          <ul class="rows">
            {found.map((d) => (
              <DecisionCard
                view={view}
                d={d}
                note={d.match === 'meaning' ? t('search.byMeaning') : undefined}
              />
            ))}
          </ul>
        </section>
      ) : (
        <section class="empty">
          <h2>{t(asked ? 'search.none' : 'search.first')}</h2>
          <p>{t(asked ? 'search.noneHint' : 'search.firstHint')}</p>
          <a
            class="button"
            href={`/new?title=${encodeURIComponent(filters.q)}${filters.feature ? `&feature=${filters.feature}` : ''}`}
          >
            {t('search.record')}
          </a>
        </section>
      )}
    </Layout>
  );
}
