import { type DecisionSummary, onlyRationale, type Queue } from '../decisions/lists';
import type { Key } from '../i18n';
import { Icon } from './icon';
import { Layout, type View } from './layout';
import { DecisionCard, Flash, RowMenu } from './parts';

export function QueuePage({ view, queue }: { view: View; queue: Queue }) {
  const { t } = view;
  const section = (title: Key, items: { d: DecisionSummary; note?: string }[]) =>
    items.length > 0 && (
      <section>
        <h2 class="list-heading">
          {t(title)} <span>{items.length}</span>
        </h2>
        <ul class="rows">
          {items.map(({ d, note }) => (
            <DecisionCard view={view} d={d} note={note} />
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
