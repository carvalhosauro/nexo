import type { FeatureCoverage } from '../decisions/coverage';
import { Icon } from './icon';
import { Layout, type View } from './layout';
import { HealthBadge, LastDecision, SetupArea } from './parts';

type Props = { view: View; features: FeatureCoverage[]; now: Date };

/** The newest of the last decisions, since dates in this form sort as text. */
const newest = (features: FeatureCoverage[]) =>
  features.reduce<string | null>(
    (last, f) => (f.lastDecision && f.lastDecision > (last ?? '') ? f.lastDecision : last),
    null,
  );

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
      {f.decisions > 0 && (
        <p class="meta">
          <span>
            {view.t(f.decisions === 1 ? 'features.one' : 'features.many', { n: f.decisions })}
          </span>
          {f.lastDecision && <LastDecision view={view} date={f.lastDecision} now={now} />}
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

const NoFeatures = ({ view: { t } }: { view: View }) => (
  <section class="empty">
    <Icon name="feature" />
    <h2>{t('features.none')}</h2>
    <p>{t('features.noneHint')}</p>
    <a class="button" href="/new">
      {t('nav.new')}
    </a>
  </section>
);

export function FeaturesPage({ view, features, hasAreas, now }: Props & { hasAreas: boolean }) {
  const { t, person } = view;
  const areas = [...new Set(features.map((f) => f.areaId))];
  return (
    <Layout view={view} title={t('nav.features')}>
      <header class="heading">
        <h1>{t('nav.features')}</h1>
        {hasAreas && <p class="soft">{t('features.hint')}</p>}
        {hasAreas && person?.role === 'admin' && (
          <a href="/admin/features">{t('features.manage')}</a>
        )}
      </header>
      {!hasAreas && <SetupArea view={view} />}
      {hasAreas && features.length === 0 && <NoFeatures view={view} />}
      {areas.map((id) => (
        <AreaSection view={view} now={now} features={features.filter((f) => f.areaId === id)} />
      ))}
    </Layout>
  );
}
