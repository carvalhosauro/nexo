import { type FeatureCoverage, newest } from '../decisions/coverage';
import type { MonthCount } from '../decisions/stats';
import type { Context } from '../taxonomy';
import { CoverageBar, Spark } from './charts';
import { Icon } from './icon';
import { Layout, may, type View } from './layout';
import { EditArea, HowItFits, NewAreas, NewFeature } from './organize';
import { ActivityNote, Flash, HealthBadge, LastDecision, Pop, SetupArea } from './parts';

type Months = Map<number, MonthCount[]>;
type Area = Context['areas'][number];
type Props = { view: View; features: FeatureCoverage[]; now: Date; months: Months };

function FeatureRow({
  view,
  feature: f,
  now,
  months,
}: Omit<Props, 'features'> & { feature: FeatureCoverage }) {
  const mine = months.get(f.id) ?? [];
  const max = Math.max(...[...months.values()].flat().map((m) => m.count));
  return (
    <li class="row" id={`feature-${f.id}`}>
      <div class="row-head">
        <a class="row-title" href={`/f/${f.id}`}>
          {f.name}
        </a>
        {f.decisions > 0 && <Spark months={mine} max={max} />}
        <HealthBadge view={view} health={f.health} />
        {may(view, 'manager') && (
          <a
            class="row-edit"
            href={`/f/${f.id}/edit`}
            aria-label={view.t('feature.edit', { name: f.name })}
          >
            <Icon name="edit" />
          </a>
        )}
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

const NewLabel = ({ text }: { text: string }) => (
  <>
    <Icon name="new" /> {text}
  </>
);

/** An area and the features inside it. It can be folded. */
function AreaSection({ view, area, features, now, months }: Props & { area: Area }) {
  const { t } = view;
  const last = newest(features);
  const count = features.length;
  return (
    <section class="area" id={`area-${area.id}`}>
      <details open>
        <summary>
          <Icon name="next" />
          <h2>{area.name}</h2>
          {count > 0 && (
            <span class="soft">{t(count === 1 ? 'area.one' : 'area.many', { n: count })}</span>
          )}
          {count > 0 && <CoverageBar view={view} features={features} />}
          {last && <LastDecision view={view} date={last} now={now} />}
        </summary>
        {count === 0 && <p class="soft">{t('area.empty')}</p>}
        <ul class="rows">
          {features.map((feature) => (
            <FeatureRow {...{ view, feature, now, months }} />
          ))}
        </ul>
        {may(view, 'member') && (
          <div class="area-actions">
            <Pop
              view={view}
              id={`new-in-${area.id}`}
              label={t('feature.newIn', { area: area.name })}
              trigger={<NewLabel text={t('feature.new')} />}
            >
              <NewFeature view={view} areaId={area.id} />
            </Pop>
            {may(view, 'manager') && (
              <Pop
                view={view}
                id={`edit-area-${area.id}`}
                label={t('area.editOne', { name: area.name })}
                trigger={t('area.edit')}
              >
                <EditArea view={view} {...area} empty={count === 0} />
              </Pop>
            )}
          </div>
        )}
      </details>
    </section>
  );
}

/** The first area is created right here. */
const NoAreas = ({ view }: { view: View }) =>
  may(view, 'manager') ? (
    <section id="new-area">
      <h2>{view.t('area.first')}</h2>
      <NewAreas view={view} />
    </section>
  ) : (
    <SetupArea view={view} />
  );

export const NoFeatures = ({ view, view: { t } }: { view: View }) => (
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
      <header class="heading titled">
        <h1>{t('nav.features')}</h1>
        <p class="soft">{t('features.hint')}</p>
        {hasAreas && may(view, 'manager') && (
          <div class="actions">
            <Pop
              view={view}
              id="new-area"
              label={t('area.new')}
              trigger={<NewLabel text={t('area.new')} />}
            >
              <NewAreas view={view} />
            </Pop>
          </div>
        )}
      </header>
      <Flash view={view} />
      {!hasFeatures && <HowItFits view={view} />}
      {!hasAreas && <NoAreas view={view} />}
      {hasFeatures && (
        <nav class="tabs" aria-label={t('nav.features')}>
          {tabs.map(([href, key]) => (
            <a href={href} aria-current={path === href ? 'page' : undefined}>
              {t(key)}
            </a>
          ))}
        </nav>
      )}
      {hasAreas && children}
    </Layout>
  );
}

export function FeaturesPage(props: Props & { areas: Area[] }) {
  const { features, areas, ...rest } = props;
  return (
    <FeaturesFrame view={rest.view} hasAreas={areas.length > 0} hasFeatures={features.length > 0}>
      {areas.map((area) => (
        <AreaSection
          {...rest}
          area={area}
          features={features.filter((f) => f.areaId === area.id)}
        />
      ))}
    </FeaturesFrame>
  );
}
