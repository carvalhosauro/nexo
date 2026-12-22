import type { NoticeKind } from '../decisions/notices';
import type { DecisionView } from '../decisions/read';
import type { Env } from '../env';
import { type Key, t } from '../i18n';
import type { Person } from '../people';

const MAX_FIELD = 1700;
const HTML: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };

/** Escapes for a card, cutting between characters and never inside an entity. */
function safe(text: string, max: number): string {
  let out = '';
  for (const char of text) {
    const next = HTML[char] ?? char;
    if (out.length + next.length > max) return `${out}…`;
    out += next;
  }
  return out;
}

type CardProps = {
  kind: NoticeKind;
  d: DecisionView;
  person: Pick<Person, 'id' | 'lang'>;
  env: Env;
  reminder?: boolean;
  /** What happened after a click. The card then stops offering answers. */
  note?: { key: Key; name?: string };
};
type Say = (key: Key, vars?: Record<string, string | number>) => string;

const paragraph = (text: string) => ({ textParagraph: { text } });

function field(say: Say, key: Key, value: string | null | undefined, max = MAX_FIELD): object[] {
  return value ? [paragraph(`<b>${safe(say(key), 60)}</b>\n${safe(value, max)}`)] : [];
}

/** The text being asked about: a suggested reason, or the decision as it stands. */
const askedOf = ({ kind, d }: CardProps) => (kind === 'approve' && d.proposed) || d.current;

const replacesOf = ({ kind, d }: CardProps) =>
  d.replaces?.status === 'pending' && kind !== 'contested' ? d.replaces : null;

const isRevocation = ({ kind, d }: CardProps) =>
  kind === 'retire' && d.replaces?.status !== 'pending';

/** Why someone objected or wants the decision ended. */
function motive(props: CardProps, say: Say): object[] {
  const { kind, d } = props;
  if (isRevocation(props)) {
    return field(say, 'action.reason', d.requests.find((r) => r.kind === 'revoke')?.reason);
  }
  if (kind !== 'contested') return [];
  const objection = [...askedOf(props).responses]
    .reverse()
    .find((r) => r.kind === 'contest')?.reason;
  return field(say, 'action.reason', objection ?? d.replaces?.reason, 1000);
}

function why({ kind, ...props }: CardProps, say: Say): object[] {
  const { rationale } = askedOf({ kind, ...props });
  if (kind === 'approve' && !rationale) return [paragraph(safe(say('decision.whyPending'), 60))];
  return field(say, 'decision.why', rationale, 1200);
}

function widgetsOf(props: CardProps, say: Say): object[] {
  const { kind, d, note } = props;
  const asked = askedOf(props);
  const replaces = replacesOf(props);
  return [
    ...(note ? [paragraph(`<b>${safe(say(note.key, { name: note.name ?? '' }), 300)}</b>`)] : []),
    paragraph(safe(asked.title, 300)),
    ...motive(props, say),
    ...(replaces
      ? [
          paragraph(safe(say('chat.replaces', { n: replaces.number }), 200)),
          ...field(say, 'decision.before', replaces.choice, 800),
        ]
      : []),
    ...field(say, kind === 'ack' ? 'decision.now' : 'decision.proposal', asked.choice, 1200),
    ...why(props, say),
    paragraph(safe(say('chat.recordedBy', { name: d.recordedBy.name }), 200)),
  ];
}

function buttonsOf(props: CardProps, say: Say): object[] {
  const { kind, d, person, env, note } = props;
  const url = `${env.publicUrl}/d/${d.number}`;
  const link = (key: Key) => ({ text: say(key), onClick: { openLink: { url } } });
  // Letting go of an old decision needs both texts side by side, so it happens on the web.
  if (kind !== 'approve' || note || replacesOf(props)) return [link('chat.open')];
  const action = {
    // Add-ons call this address; plain Chat apps only read the parameters.
    function: `${env.publicUrl}/webhooks/google-chat`,
    parameters: [
      { key: 'action', value: 'approve' },
      { key: 'decision', value: String(d.number) },
      { key: 'revision', value: String(askedOf(props).id) },
      { key: 'person', value: String(person.id) },
    ],
  };
  return [
    { text: say('action.approve'), onClick: { action } },
    link('action.contest'),
    link('chat.open'),
  ];
}

/** A message about a decision. Text typed by people appears only inside the card, escaped. */
export function decisionCard(props: CardProps) {
  const { kind, d, person, reminder = false } = props;
  const say: Say = (key, vars) => t(person.lang ?? 'pt-BR', key, vars);
  const title = say(isRevocation(props) ? 'chat.revoke' : `chat.${kind}`, { n: d.number });
  const buttons = buttonsOf(props, say);
  return {
    text: reminder ? `${say('chat.reminder')} ${title}` : title,
    cardsV2: [
      {
        cardId: `decision-${d.number}`,
        card: {
          header: { title, subtitle: `${d.area} › ${d.feature.name}` },
          sections: [{ widgets: [...widgetsOf(props, say), { buttonList: { buttons } }] }],
        },
      },
    ],
  };
}
