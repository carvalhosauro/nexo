import type { TimelineEntry } from '../decisions/timeline';
import { Layout, type View } from './layout';
import { Timeline } from './timeline';

export function FeaturePage(props: {
  view: View;
  feature: { id: number; name: string; area: string; areaId: number };
  entries: TimelineEntry[];
}) {
  const { view, feature, entries } = props;
  const { t } = view;
  return (
    <Layout view={view} title={feature.name}>
      <header class="heading">
        <p class="meta">
          <a href={`/?area=${feature.areaId}`}>{feature.area}</a>
        </p>
        <h1>{feature.name}</h1>
      </header>
      {entries.length === 0 ? (
        <section class="empty">
          <h2>{t('feature.empty')}</h2>
          <a class="button" href={`/new?feature=${feature.id}`}>
            {t('search.record')}
          </a>
        </section>
      ) : (
        <section>
          <h2>{t('feature.timeline')}</h2>
          <Timeline view={view} entries={entries} />
          <a class="button" href={`/new?feature=${feature.id}`}>
            {t('search.record')}
          </a>
        </section>
      )}
    </Layout>
  );
}
