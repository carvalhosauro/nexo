import type { FeatureCoverage, Health } from '../decisions/coverage';
import type { MonthCount, StatusCounts } from '../decisions/stats';
import { Icon } from './icon';
import { STATUSES, type View } from './layout';

type Part = { fill: string; count: number };

/** One whole split into parts, on one thin line. The text beside it carries the figures. */
function Segments({ parts, label, name }: { parts: Part[]; label: string; name: string }) {
  const total = parts.reduce((sum, p) => sum + p.count, 0);
  let start = 0;
  return (
    <svg class={name} role="img" aria-label={label} width="100%" height="8">
      <title>{label}</title>
      {parts
        .filter((p) => p.count > 0)
        .map((p) => {
          const x = start;
          start += (p.count / total) * 100;
          return (
            <>
              <rect class={`fill-${p.fill}`} x={`${x}%`} width={`${start - x}%`} height="8" />
              {x > 0 && <rect class="gap" x={`${x}%`} width="2" height="8" />}
            </>
          );
        })}
    </svg>
  );
}

/** How the decisions split by state. Each state in the legend leads to its list. */
export function StatusSplit({ view, counts }: { view: View; counts: StatusCounts }) {
  const { t } = view;
  const total = STATUSES.reduce((sum, s) => sum + counts[s], 0);
  return (
    <div class="card">
      <h2>
        {t('chart.states')} <strong>{total}</strong>
      </h2>
      <Segments
        name="split"
        label={STATUSES.map((s) => `${t(`status.${s}`)}: ${counts[s]}`).join(', ')}
        parts={STATUSES.map((s) => ({ fill: s, count: counts[s] }))}
      />
      <ul class="legend">
        {STATUSES.map((s) => (
          <li class={s}>
            <a href={`/?status=${s}`}>
              <Icon name={s} />
              <span>{t(`status.${s}`)}</span>
              <strong>{counts[s]}</strong>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

const HEALTHS: Health[] = ['recorded', 'incomplete', 'disputed', 'empty'];

/** How much of an area is recorded. */
export function CoverageBar({ view, features }: { view: View; features: FeatureCoverage[] }) {
  const count = (health: Health) => features.filter((f) => f.health === health).length;
  const label = HEALTHS.map((h) => `${view.t(`health.${h}`)}: ${count(h)}`).join(', ');
  return (
    <div class="coverage">
      <Segments
        name="coverage-bar"
        label={label}
        parts={HEALTHS.map((h) => ({ fill: h, count: count(h) }))}
      />
      <span>{view.t('chart.covered', { done: count('recorded'), total: features.length })}</span>
    </div>
  );
}

const PLOT = { top: 18, height: 64, labels: 20 };
const SLOT = 100 / 12;

function monthName(view: View, month: string, style: 'short' | 'long'): string {
  const options: Intl.DateTimeFormatOptions =
    style === 'short' ? { month: 'short' } : { month: 'long', year: 'numeric' };
  const name = new Intl.DateTimeFormat(view.lang, { ...options, timeZone: 'UTC' });
  return name.format(new Date(`${month}-15T12:00:00Z`)).replace('.', '');
}

function Column(props: { view: View; at: MonthCount; i: number; max: number; last: boolean }) {
  const { view, at, i, max, last } = props;
  const base = PLOT.top + PLOT.height;
  const size = max ? Math.round((at.count / max) * PLOT.height) : 0;
  const middle = `${(i + 0.5) * SLOT}%`;
  const labelled = at.count > 0 && (last || at.count === max);
  return (
    <g class={last ? 'column now' : 'column'}>
      <title>
        {monthName(view, at.month, 'long')}: {at.count}
      </title>
      <rect class="hit" x={`${i * SLOT}%`} width={`${SLOT}%`} height={base} />
      {/* The clip of the plot squares the end that touches the baseline. */}
      <svg y={PLOT.top} width="100%" height={PLOT.height} aria-hidden="true">
        {size > 0 && (
          <rect
            class="mark"
            x={`${(i + 0.2) * SLOT}%`}
            y={PLOT.height - size}
            width={`${SLOT * 0.6}%`}
            height={size + 4}
            rx="4"
          />
        )}
      </svg>
      {labelled && (
        <text x={middle} y={base - size - 5} class="value">
          {at.count}
        </text>
      )}
      <text x={middle} y={base + 15}>
        {monthName(view, at.month, 'short')}
      </text>
    </g>
  );
}

/** Decisions made in each of the last twelve months. */
export function MonthBars({ view, months }: { view: View; months: MonthCount[] }) {
  const { t } = view;
  const max = Math.max(...months.map((m) => m.count));
  const all = months.map((m) => `${monthName(view, m.month, 'long')}: ${m.count}`).join(', ');
  const base = PLOT.top + PLOT.height;
  return (
    <div class="card">
      <h2>
        {t('chart.months')} <strong>{months.reduce((sum, m) => sum + m.count, 0)}</strong>
      </h2>
      <svg
        class="months"
        role="img"
        aria-label={`${t('chart.months')}. ${all}`}
        width="100%"
        height={base + PLOT.labels}
      >
        <title>{t('chart.months')}</title>
        <rect class="axis" y={base} width="100%" height="1" />
        {months.map((at, i) => (
          <Column {...{ view, at, i, max }} last={i === months.length - 1} />
        ))}
      </svg>
    </div>
  );
}

/** The same months, small enough for a line of a list. */
export function Spark({ months, max }: { months: MonthCount[]; max: number }) {
  return (
    <svg class="spark" viewBox="0 0 94 22" width="94" height="22" aria-hidden="true">
      {months.map((m, i) => {
        const size = m.count ? Math.max(4, Math.round((m.count / max) * 22)) : 1;
        const fill = m.count ? 'mark' : 'none';
        return <rect class={fill} x={i * 8} y={22 - size} width="6" height={size} rx="1.5" />;
      })}
    </svg>
  );
}
