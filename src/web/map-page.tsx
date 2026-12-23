import {
  type FeatureCoverage,
  type FeatureLink,
  type Gap,
  type Todo,
  todos,
} from '../decisions/coverage';
import type { Context } from '../taxonomy';
import { FeaturesFrame, NoFeatures } from './features';
import { Icon } from './icon';
import { asset, may, type View } from './layout';
import { CoverageMap } from './map';
import { ActivityNote, HealthBadge, LastDecision, Picker } from './parts';

type Props = { view: View; features: FeatureCoverage[]; links: FeatureLink[]; now: Date };

const HEALTHS = ['disputed', 'incomplete', 'recorded', 'empty'] as const;

function Missing({ view, gap }: { view: View; gap: Gap }) {
  if (gap.pending.length === 0) return null;
  return <span class="missing">{view.t('missing', { names: gap.pending.join(', ') })}</span>;
}

/** One thing missing. The whole line leads to where it is solved. */
function Item({ view, todo }: { view: View; todo: Todo }) {
  const { feature: f, kind } = todo;
  const gap = 'gap' in todo ? todo.gap : null;
  const title = gap ? `D-${gap.number} ${gap.title || view.t('decision.redacted')}` : f.name;
  return (
    <li class="row">
      <a
        class="row-title"
        href={
          gap ? `/d/${gap.number}` : may(view, 'member') ? `/new?feature=${f.id}` : `/f/${f.id}`
        }
      >
        {title}
      </a>
      <p class="meta">
        <a href={`/f/${f.id}`}>{gap ? `${f.area} › ${f.name}` : f.area}</a>
        {gap && <Missing view={view} gap={gap} />}
        <span class="fix">
          {view.t(`fix.${kind}`)} <Icon name="arrow" />
        </span>
      </p>
    </li>
  );
}

/** Grouped by what is wrong. One group open at a time keeps the list short. */
function Todos({ view, features }: { view: View; features: FeatureCoverage[] }) {
  const { t } = view;
  const list = todos(features);
  const kinds = [...new Set(list.map((x) => x.kind))];
  return (
    <section class="todos">
      <h2>{t('todo.title')}</h2>
      {list.length === 0 && <p class="soft">{t('todo.nothing')}</p>}
      {kinds.map((kind, i) => {
        const own = list.filter((x) => x.kind === kind);
        return (
          <details name="todo" open={i === 0}>
            <summary>
              {t(`todo.${kind}`)} <span class="count">{own.length}</span>
            </summary>
            {kind === 'unrecorded' && <p class="soft">{t('todo.unrecordedHint')}</p>}
            <ul class="rows">
              {own.map((todo) => (
                <Item view={view} todo={todo} />
              ))}
            </ul>
          </details>
        );
      })}
    </section>
  );
}

function Joined(props: { label: string; ids: number[]; features: FeatureCoverage[] }) {
  const joined = props.features.filter((f) => props.ids.includes(f.id));
  if (joined.length === 0) return null;
  return (
    <p>
      {props.label}: {joined.map((f) => f.name).join(', ')}
    </p>
  );
}

/** What a node says when it is opened. */
function Summary({ view, features, links, now, feature: f }: Props & { feature: FeatureCoverage }) {
  const { t } = view;
  const others = (kind: FeatureLink['kind'], side: 'from' | 'to') =>
    links
      .filter((l) => l.kind === kind && l[side] === f.id)
      .map((l) => (side === 'from' ? l.to : l.from));
  const missing = todos([f]);
  const conflicts = [...others('conflicts_with', 'from'), ...others('conflicts_with', 'to')];
  return (
    <div popover="auto" id={`node-${f.id}`} class="pop" role="dialog" aria-label={f.name}>
      <div class="pop-head">
        <h2>{f.name}</h2>
        <button
          type="button"
          class="plain"
          popovertarget={`node-${f.id}`}
          popovertargetaction="hide"
        >
          {t('form.close')}
        </button>
      </div>
      <p class="meta">
        <HealthBadge view={view} health={f.health} />
        {f.activity && <ActivityNote view={view} activity={f.activity} />}
        {f.lastDecision && <LastDecision view={view} date={f.lastDecision} now={now} />}
      </p>
      <Joined label={t('map.depends')} ids={others('depends_on', 'from')} features={features} />
      <Joined label={t('map.dependedOn')} ids={others('depends_on', 'to')} features={features} />
      <Joined label={t('map.conflicts')} ids={conflicts} features={features} />
      {missing.length > 0 && (
        <ul class="rows">
          {missing.map((todo) => (
            <Item view={view} todo={todo} />
          ))}
        </ul>
      )}
      <a class="button" href={`/f/${f.id}`}>
        {t('map.open')}
      </a>
    </div>
  );
}

function Legend({ view }: { view: View }) {
  const { t } = view;
  return (
    <details class="legend">
      <summary>{t('map.legend')}</summary>
      <p class="meta">
        {HEALTHS.map((health) => (
          <HealthBadge view={view} health={health} />
        ))}
        <span class="line depends_on">{t('map.depends')}</span>
        <span class="line conflicts_with">{t('map.conflicts')}</span>
      </p>
      <p class="soft">
        {t('map.size')} {t('map.marks')} {t('map.hint')}
      </p>
    </details>
  );
}

/** They need the script, which shows them. */
function Tools({ view }: { view: View }) {
  const { t } = view;
  return (
    <div class="map-tools" hidden>
      <button type="button" id="map-jump" class="second">
        <Icon name="search" />
        {t('map.jump')}
      </button>
      <div class="zoom">
        <button type="button" data-zoom="out" aria-label={t('map.zoomOut')}>
          <Icon name="minus" />
        </button>
        <button type="button" data-zoom="reset" title={t('map.reset')}>
          100%
        </button>
        <button type="button" data-zoom="in" aria-label={t('map.zoomIn')}>
          <Icon name="new" />
        </button>
        <button type="button" data-zoom="fit" aria-label={t('map.fit')} data-tip={t('map.fit')}>
          <Icon name="fit" />
        </button>
      </div>
    </div>
  );
}

export function MapPage(props: Props & { areas: Context['areas'] }) {
  const { view, features, links, now, areas } = props;
  if (features.length === 0) {
    return (
      <FeaturesFrame view={view} hasAreas={areas.length > 0} hasFeatures={false}>
        <NoFeatures view={view} />
      </FeaturesFrame>
    );
  }
  return (
    <FeaturesFrame view={view} hasAreas hasFeatures>
      <div class="coverage">
        <Todos view={view} features={features} />
        {/* It moves on its own, so the keyboard has to reach it. */}
        <section class="canvas" tabindex={0} aria-label={view.t('map.title')}>
          <CoverageMap {...{ view, features, links, now }} />
          <Tools view={view} />
          <Legend view={view} />
        </section>
      </div>
      {features.map((feature) => (
        <Summary {...{ view, features, links, now, feature }} />
      ))}
      <Picker view={view} />
      <script src={asset('board.js')} defer />
    </FeaturesFrame>
  );
}
