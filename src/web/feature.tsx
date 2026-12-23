import type { FeatureCoverage } from '../decisions/coverage';
import type { MonthCount } from '../decisions/stats';
import type { TimelineEntry } from '../decisions/timeline';
import { MonthBars } from './charts';
import { Icon } from './icon';
import { Layout, may, type View } from './layout';
import { ActivityNote, HealthBadge, LastDecision } from './parts';
import { Timeline } from './timeline';

type Seen = { view: View; seen: FeatureCoverage; months: MonthCount[]; now: Date };

/** The feature in figures, before its history. */
function Summary({ view, seen, months, now }: Seen) {
  const { t } = view;
  return (
    <div class="overview">
      <div class="card">
        <h2>{t('feature.state')}</h2>
        <HealthBadge view={view} health={seen.health} />
        <dl class="figures">
          <div>
            <dt>{t('feature.inForce')}</dt>
            <dd>{seen.inForce}</dd>
          </div>
          <div>
            <dt>{t('feature.total')}</dt>
            <dd>{seen.decisions}</dd>
          </div>
          <div>
            <dt>{t('feature.gaps')}</dt>
            <dd>{seen.gaps.length}</dd>
          </div>
        </dl>
        <p class="meta">
          {seen.lastDecision && <LastDecision view={view} date={seen.lastDecision} now={now} />}
          {seen.activity && <ActivityNote view={view} activity={seen.activity} />}
        </p>
      </div>
      <MonthBars view={view} months={months} />
    </div>
  );
}

export function FeaturePage(props: {
  view: View;
  feature: { id: number; name: string; area: string; areaId: number };
  entries: TimelineEntry[];
  seen: FeatureCoverage | undefined;
  months: MonthCount[];
  now: Date;
}) {
  const { view, feature, entries, seen, months, now } = props;
  const { t } = view;
  const record = may(view, 'member') && (
    <a class="button" href={`/new?feature=${feature.id}`} aria-label={t('search.record')}>
      <Icon name="new" />
      <span class="wide">{t('search.record')}</span>
    </a>
  );
  return (
    <Layout
      view={view}
      title={feature.name}
      mark={seen && <HealthBadge view={view} health={seen.health} />}
      records
      actions={
        <>
          {may(view, 'manager') && (
            <a
              class="button second"
              href={`/f/${feature.id}/edit`}
              aria-label={t('feature.edit', { name: feature.name })}
            >
              <Icon name="edit" />
              <span class="wide">{t('action.edit')}</span>
            </a>
          )}
          {record}
        </>
      }
    >
      <header class="heading">
        <p class="meta">
          <a href={`/?area=${feature.areaId}`}>{feature.area}</a>
        </p>
        <h1>{feature.name}</h1>
      </header>
      {entries.length === 0 ? (
        <section class="empty">
          <Icon name="feature" />
          <h2>{t('feature.empty')}</h2>
        </section>
      ) : (
        <>
          {seen && <Summary {...{ view, seen, months, now }} />}
          <section>
            <h2>{t('feature.timeline')}</h2>
            <Timeline view={view} entries={entries} />
          </section>
        </>
      )}
    </Layout>
  );
}
