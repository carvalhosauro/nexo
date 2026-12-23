import type { MonthCount } from '../decisions/stats';
import type { ProductEntry } from '../decisions/timeline';
import type { Context } from '../taxonomy';
import { MonthBars } from './charts';
import { Icon } from './icon';
import { Layout, type View } from './layout';
import { calendar, LastDecision, Picker, Select, SetupArea } from './parts';
import { Timeline } from './timeline';

type Filters = { area?: number | undefined; feature?: number | undefined };

/** The same page with these filters, continuing after an entry when there is one. */
function address({ area, feature }: Filters, after: string): string {
  const query = new URLSearchParams();
  if (area) query.set('area', String(area));
  if (feature) query.set('feature', String(feature));
  query.set('after', after);
  return `/timeline?${query}`;
}

function Narrow(props: { view: View; filters: Filters; context: Context }) {
  const { view, filters, context } = props;
  const { t } = view;
  const any = t('search.any');
  return (
    <form class="timeline-filters" action="/timeline">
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
        options={context.features.map((f) => ({ value: f.id, label: `${f.area} › ${f.name}` }))}
      />
      <button type="submit" class="second">
        {t('search.apply')}
      </button>
    </form>
  );
}

/** Entries that follow each other in the same month, under one heading. */
function byMonth(entries: ProductEntry[]): ProductEntry[][] {
  const months: ProductEntry[][] = [];
  for (const entry of entries) {
    const current = months.at(-1);
    if (current?.[0]?.date.slice(0, 7) === entry.date.slice(0, 7)) current.push(entry);
    else months.push([entry]);
  }
  return months;
}

export function TimelinePage(props: {
  view: View;
  filters: Filters;
  context: Context;
  entries: ProductEntry[];
  next: string | null;
  last: string | null;
  now: Date;
  months: MonthCount[];
}) {
  const { view, filters, context, entries, next, last, now, months } = props;
  const { t } = view;
  const filtered = Boolean(filters.area || filters.feature);
  return (
    <Layout view={view} title={t('nav.timeline')}>
      <header class="heading">
        <h1>{t('nav.timeline')}</h1>
        <p class="soft">{t('timeline.hint')}</p>
      </header>
      {context.areas.length === 0 ? (
        <SetupArea view={view} />
      ) : (
        <Narrow view={view} filters={filters} context={context} />
      )}
      <Picker view={view} />
      {filtered && (
        <p class="meta timeline-last">
          {last && <LastDecision view={view} date={last} now={now} />}
          <a href="/timeline">{t('search.clear')}</a>
        </p>
      )}
      {entries.length > 0 && <MonthBars view={view} months={months} />}
      {context.areas.length > 0 && entries.length === 0 && (
        <section class="empty">
          <Icon name="history" />
          <h2>{t(filtered ? 'timeline.none' : 'search.first')}</h2>
        </section>
      )}
      {byMonth(entries).map((month) => (
        <section>
          <h2 class="month">{calendar(view, month[0]?.date ?? '', 'month')}</h2>
          <Timeline view={view} entries={month} place />
        </section>
      ))}
      {next && (
        <p>
          <a class="button" href={address(filters, next)}>
            {t('timeline.older')}
          </a>
        </p>
      )}
    </Layout>
  );
}
