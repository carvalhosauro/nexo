import { type DecisionSummary, onlyRationale, type Queue } from '../decisions/lists';
import type { CardDetails } from '../decisions/stats';
import type { Key } from '../i18n';
import { Icon } from './icon';
import { Layout, type View } from './layout';
import { ago, DecisionCard, Flash, RowMenu } from './parts';

type Cards = Map<number, CardDetails>;

/** How long it waits, and the way to answer it. */
function Answer(props: { view: View; card: CardDetails | undefined; now: Date }) {
  const { view, card, now } = props;
  return (
    <>
      {card && <span>{view.t('queue.since', { ago: ago(view, card.since, now) })}</span>}
      {/* The whole line is the link. */}
      <span class="answer">
        {view.t('queue.answer')} <Icon name="arrow" />
      </span>
    </>
  );
}

export function QueuePage(props: { view: View; queue: Queue; cards: Cards; now: Date }) {
  const { view, queue, cards, now } = props;
  const { t } = view;
  const section = (title: Key, items: { d: DecisionSummary; note?: string }[]) =>
    items.length > 0 && (
      <section>
        <h2 class="list-heading">
          {t(title)} <span>{items.length}</span>
        </h2>
        <ul class="rows">
          {items.map(({ d, note }) => (
            <DecisionCard
              view={view}
              d={d}
              note={note}
              action={<Answer {...{ view, now }} card={cards.get(d.number)} />}
            />
          ))}
        </ul>
      </section>
    );
  const plain = (list: DecisionSummary[]) => list.map((d) => ({ d }));
  const approve = queue.approve.map((d) =>
    queue.rationale.some((r) => r.number === d.number) ? { d, note: t('queue.rationale') } : { d },
  );
  const release = queue.retire.map((r) =>
    r.successor
      ? {
          d: r.successor,
          note: t('queue.wouldReplace', { n: r.decision.number, title: r.decision.title }),
        }
      : { d: r.decision, note: t('queue.wouldRevoke', { reason: r.reason ?? '' }) },
  );
  return (
    <Layout view={view} title={t('nav.queue')}>
      <h1>{t('nav.queue')}</h1>
      <Flash view={view} />
      {section('queue.approve', approve)}
      {section('queue.release', release)}
      {section('queue.rationale', plain(onlyRationale(queue)))}
      {section('queue.acknowledge', plain(queue.acknowledge))}
      {view.waiting > 0 && <RowMenu view={view} />}
      {view.waiting === 0 && (
        <section class="empty">
          <Icon name="queue" />
          <h2>{t('queue.empty')}</h2>
          <p>{t('queue.emptyHint')}</p>
          <a href="/">{t('error.home')}</a>
        </section>
      )}
    </Layout>
  );
}
