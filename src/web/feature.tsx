import type { TimelineEntry } from '../decisions/lists';
import { Layout, type View } from './layout';
import { calendar, StatusBadge } from './parts';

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
          <ol class="timeline">
            {entries.map((e) => (
              <li class={e.until ? 'past' : ''}>
                <p class="when">
                  <time datetime={e.date}>{calendar(view, e.date, e.precision)}</time>
                  {e.until && (
                    <span>{t('feature.until', { date: calendar(view, e.until, 'day') })}</span>
                  )}
                  {e.dateIsRecorded && <span>({t('feature.recordedOn')})</span>}
                </p>
                <div>
                  <div class="row-head">
                    <span class="number">D-{e.number}</span>
                    <a class="row-title" href={`/d/${e.number}`}>
                      {e.title}
                    </a>
                    <StatusBadge view={view} status={e.status} />
                  </div>
                  {e.choice && <p class="row-choice">{e.choice}</p>}
                  {e.replacedBy && (
                    <p class="meta">
                      <span>
                        {t('feature.replacedBy')}{' '}
                        <a href={`/d/${e.replacedBy}`}>D-{e.replacedBy}</a>
                      </span>
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ol>
          <a class="button" href={`/new?feature=${feature.id}`}>
            {t('search.record')}
          </a>
        </section>
      )}
    </Layout>
  );
}
