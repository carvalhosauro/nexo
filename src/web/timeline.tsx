import { chainOf, type TimelineEntry } from '../decisions/timeline';
import { Icon } from './icon';
import type { View } from './layout';
import { calendar, StatusBadge } from './parts';

/** Above this, the decision page shows only what led to the decision. */
const SHORT = 5;

type Row = { view: View; entry: TimelineEntry };

function When({ view, entry: e }: Row) {
  const { t } = view;
  return (
    <p class="when">
      <time datetime={e.date}>{calendar(view, e.date, e.precision)}</time>
      {e.until && <span>{t('feature.until', { date: calendar(view, e.until, 'day') })}</span>}
      {e.dateIsRecorded && <span>({t('feature.recordedOn')})</span>}
    </p>
  );
}

const Swap = ({ label, to }: { label: string; to: number }) => (
  <p class="meta">
    <span>
      {label} <a href={`/d/${to}`}>D-{to}</a>
    </span>
  </p>
);

/** Why the decision before this one was left behind. */
function Reason({ view, entry: e }: Row) {
  const { t } = view;
  if (e.rationale) {
    return (
      <p class="reason">
        <strong>{t('feature.reason')}</strong> {e.rationale}
      </p>
    );
  }
  return (
    <p class="reason">
      <strong>{t('feature.reason')}</strong>{' '}
      {e.rationaleHidden ? (
        <em>{t('decision.redacted')}</em>
      ) : (
        <span class="pending">{t('decision.pending')}</span>
      )}
    </p>
  );
}

function Entry(props: Row & { current: boolean; place: boolean }) {
  const { view, entry: e, current, place } = props;
  const { t } = view;
  return (
    <li class={e.until ? 'past' : ''} aria-current={current ? 'true' : undefined}>
      <When view={view} entry={e} />
      <div>
        <div class="row-head">
          <span class="number">D-{e.number}</span>
          <a class="row-title" href={`/d/${e.number}`}>
            {e.title || <em>{t('decision.redacted')}</em>}
          </a>
          <StatusBadge view={view} status={e.status} />
        </div>
        {place && (
          <p class="meta">
            <a class="feature-link" href={`/f/${e.featureId}`}>
              <Icon name="feature" />
              {e.area} › {e.feature}
            </a>
          </p>
        )}
        {e.choice && <p class="row-choice">{e.choice}</p>}
        {e.replaces && <Swap label={t('feature.replaces')} to={e.replaces} />}
        {e.replaces && <Reason view={view} entry={e} />}
        {e.replacedBy && <Swap label={t('feature.replacedBy')} to={e.replacedBy} />}
        {e.revokedWhy && <p class="reason">{t('decision.revokedWhy', { reason: e.revokedWhy })}</p>}
      </div>
    </li>
  );
}

type Entries = { view: View; entries: TimelineEntry[] };

/** With `place`, each entry says which feature it belongs to. */
export const Timeline = (p: Entries & { current?: number; place?: boolean }) => (
  <ol class="timeline">
    {p.entries.map((e) => (
      <Entry view={p.view} entry={e} current={e.number === p.current} place={p.place ?? false} />
    ))}
  </ol>
);

/** How the decision came to be, on its own page. Nothing when it stands alone. */
export function Story(props: {
  view: View;
  entries: TimelineEntry[];
  number: number;
  feature: { id: number; name: string };
}) {
  const { view, entries, number, feature } = props;
  if (entries.length < 2) return null;
  const long = entries.length > SHORT;
  const shown = long ? chainOf(entries, number) : entries;
  return (
    <section class="story">
      <h2>{view.t('decision.story')}</h2>
      {shown.length > 1 && <Timeline view={view} entries={shown} current={number} />}
      {long && (
        <p>
          <a class="alone" href={`/f/${feature.id}`}>
            {view.t('decision.wholeStory', { name: feature.name })}
          </a>
        </p>
      )}
    </section>
  );
}
