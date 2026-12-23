import type { DecisionView } from '../decisions/read';
import type { PersonRef } from '../decisions/types';
import { Avatar } from './avatar';
import { Icon } from './icon';
import type { View } from './layout';
import { day } from './parts';

type Stand = { tone: 'good' | 'wait' | 'bad' | 'none'; text: string };
const ICONS = { good: 'check', wait: 'awaiting', bad: 'contested', none: 'open' } as const;

/** Where someone who approves this decision stands. */
function approverStand(view: View, d: DecisionView, person: PersonRef): Stand {
  const { t } = view;
  const answer = d.current.responses
    .filter((r) => r.person.id === person.id && r.kind !== 'ack')
    .at(-1);
  if (answer?.kind === 'contest') return { tone: 'bad', text: t('face.contested') };
  if (d.pendingApprovers.some((p) => p.id === person.id)) {
    return { tone: 'wait', text: t('face.toApprove') };
  }
  if (!answer) return { tone: 'none', text: t('face.approver') };
  const did = person.id === d.recordedBy.id ? 'decision.recordedAndApproved' : 'face.approved';
  return { tone: 'good', text: `${t(did)}, ${day(view, answer.at)}` };
}

/** Everyone who approves or was tagged, each with what they did about it. */
export function People({ view, d }: { view: View; d: DecisionView }) {
  const { t } = view;
  const approves = new Set(d.approvers.map((a) => a.person.id));
  const rows = [
    ...d.approvers.map(({ person }) => ({ person, stand: approverStand(view, d, person) })),
    ...d.participants
      .filter((p) => !approves.has(p.person.id))
      .map(({ person, seenRevision }) => ({
        person,
        stand: (seenRevision === null
          ? { tone: 'wait', text: t('face.unseen') }
          : { tone: 'good', text: t('face.aware') }) as Stand,
      })),
  ];
  const approved = d.approvers.filter((a) => a.approved).length;
  return (
    <>
      <h2>
        {t('face.people')}
        {d.approvers.length > 0 && (
          <span>{t('face.count', { done: approved, total: d.approvers.length })}</span>
        )}
      </h2>
      {rows.length === 0 && <p class="soft">{t('face.nobody')}</p>}
      <ul class="people">
        {rows.map(({ person, stand }) => (
          <li class={`face ${stand.tone}${person.id === view.person?.id ? ' you' : ''}`}>
            <Avatar person={person} />
            <strong>{person.name}</strong>
            <span>
              <Icon name={ICONS[stand.tone]} />
              {stand.text}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}
