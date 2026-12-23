import { type FeatureCoverage, newest } from '../decisions/coverage';
import { Icon } from './icon';
import { Layout, may, type View } from './layout';
import { ActivityNote, HealthBadge, LastDecision, SetupArea } from './parts';

type Props = { view: View; features: FeatureCoverage[]; now: Date };

function FeatureRow({
  view,
  feature: f,
  now,
}: {
  view: View;
  feature: FeatureCoverage;
  now: Date;
}) {
  return (
    <li class="row">
      <div class="row-head">
        <a class="row-title" href={`/f/${f.id}`}>
          {f.name}
        </a>
        <HealthBadge view={view} health={f.health} />
      </div>
      {(f.decisions > 0 || f.activity) && (
        <p class="meta">
          {f.decisions > 0 && (
            <span>
              {view.t(f.decisions === 1 ? 'features.one' : 'features.many', { n: f.decisions })}
            </span>
          )}
          {f.lastDecision && <LastDecision view={view} date={f.lastDecision} now={now} />}
          {f.activity && <ActivityNote view={view} activity={f.activity} />}
        </p>
      )}
    </li>
  );
}

function AreaSection({ view, features, now }: Props) {
  const last = newest(features);
  return (
    <section>
      <div class="area-heading">
        <h2>{features[0]?.area}</h2>
        {last && (
          <p class="meta">
            <LastDecision view={view} date={last} now={now} />
          </p>
        )}
      </div>
      <ul class="rows">
        {features.map((feature) => (
          <FeatureRow {...{ view, feature, now }} />
        ))}
      </ul>
    </section>
  );
}

const NoFeatures = ({ view, view: { t } }: { view: View }) => (
  <section class="empty">
    <Icon name="feature" />
    <h2>{t('features.none')}</h2>
    <p>{t('features.noneHint')}</p>
    {may(view, 'member') && (
      <a class="button" href="/new">
        {t('nav.new')}
      </a>
    )}
  </section>
);

/** What the list and the map share: title, tabs and what to do when there is nothing yet. */
export function FeaturesFrame(props: {
  view: View;
  hasAreas: boolean;
  hasFeatures: boolean;
  children?: unknown;
}) {
  const { view, hasAreas, hasFeatures, children } = props;
  const { t, path } = view;
  const tabs = [
    ['/features', 'features.list'],
    ['/features/map', 'features.map'],
  ] as const;
  return (
    <Layout view={view} title={t('nav.features')}>
      <header class="heading">
        <h1>{t('nav.features')}</h1>
        {hasAreas && <p class="soft">{t('features.hint')}</p>}
        {hasAreas && may(view, 'manager') && <a href="/admin/features">{t('features.manage')}</a>}
      </header>
      {!hasAreas && <SetupArea view={view} />}
      {hasAreas && !hasFeatures && <NoFeatures view={view} />}
      {hasFeatures && (
        <nav class="tabs" aria-label={t('nav.features')}>
          {tabs.map(([href, key]) => (
            <a href={href} aria-current={path === href ? 'page' : undefined}>
              {t(key)}
            </a>
          ))}
        </nav>
      )}
      {hasFeatures && children}
    </Layout>
  );
}

export function FeaturesPage({ view, features, hasAreas, now }: Props & { hasAreas: boolean }) {
  const areas = [...new Set(features.map((f) => f.areaId))];
  return (
    <FeaturesFrame view={view} hasAreas={hasAreas} hasFeatures={features.length > 0}>
      {areas.map((id) => (
        <AreaSection view={view} now={now} features={features.filter((f) => f.areaId === id)} />
      ))}
    </FeaturesFrame>
  );
}
