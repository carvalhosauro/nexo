import type { DecisionView } from '../decisions/read';
import type { Env } from '../env';
import { type Key, t } from '../i18n';
import type { NoticeKind } from '../jobs/notify';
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

/** A message about a decision. Text typed by people appears only inside the card, escaped. */
export function decisionCard(props: {
  kind: NoticeKind;
  d: DecisionView;
  person: Pick<Person, 'id' | 'lang'>;
  env: Env;
  reminder?: boolean;
  /** What happened after a click. The card then stops offering answers. */
  note?: { key: Key; name?: string };
}) {
  const { kind, d, person, env, reminder = false, note } = props;
  const lang = person.lang ?? 'pt-BR';
  const say = (key: Key, vars?: Record<string, string | number>) => t(lang, key, vars);
  const asked = kind === 'approve' && d.proposed ? d.proposed : d.current;
  const revoke = kind === 'retire' && d.replaces?.status !== 'pending';
  const replaces = d.replaces?.status === 'pending' && kind !== 'contested' ? d.replaces : null;
  const heading: Key = revoke ? 'chat.revoke' : `chat.${kind}`;
  const url = `${env.publicUrl}/d/${d.number}`;

  const field = (key: Key, value: string | null | undefined, max = MAX_FIELD) =>
    value ? [{ textParagraph: { text: `<b>${safe(say(key), 60)}</b>\n${safe(value, max)}` } }] : [];
  const objection = [...asked.responses].reverse().find((r) => r.kind === 'contest')?.reason;
  const widgets: object[] = [
    ...(note
      ? [
          {
            textParagraph: {
              text: `<b>${safe(say(note.key, { name: note.name ?? '' }), 300)}</b>`,
            },
          },
        ]
      : []),
    { textParagraph: { text: safe(asked.title, 300) } },
    ...(kind === 'contested' ? field('action.reason', objection ?? d.replaces?.reason, 1000) : []),
    ...(revoke ? field('action.reason', d.requests.find((r) => r.kind === 'revoke')?.reason) : []),
    ...(replaces
      ? [
          { textParagraph: { text: safe(say('chat.replaces', { n: replaces.number }), 200) } },
          ...field('decision.before', replaces.choice, 800),
        ]
      : []),
    ...field(kind === 'ack' ? 'decision.now' : 'decision.proposal', asked.choice, 1200),
    ...(kind === 'approve' && !asked.rationale
      ? [{ textParagraph: { text: safe(say('decision.whyPending'), 60) } }]
      : field('decision.why', asked.rationale, 1200)),
    { textParagraph: { text: safe(say('chat.recordedBy', { name: d.recordedBy.name }), 200) } },
  ];
  const link = (key: Key) => ({ text: say(key), onClick: { openLink: { url } } });
  const buttons: object[] =
    // Letting go of an old decision needs both texts side by side, so it happens on the web.
    kind === 'approve' && !note && !replaces
      ? [
          {
            text: say('action.approve'),
            onClick: {
              action: {
                // Add-ons call this address; plain Chat apps only read the parameters.
                function: `${env.publicUrl}/webhooks/google-chat`,
                parameters: [
                  { key: 'action', value: 'approve' },
                  { key: 'decision', value: String(d.number) },
                  { key: 'revision', value: String(asked.id) },
                  { key: 'person', value: String(person.id) },
                ],
              },
            },
          },
          link('action.contest'),
          link('chat.open'),
        ]
      : [link('chat.open')];
  const title = say(heading, { n: d.number });
  return {
    text: reminder ? `${say('chat.reminder')} ${title}` : title,
    cardsV2: [
      {
        cardId: `decision-${d.number}`,
        card: {
          header: { title, subtitle: `${d.area} › ${d.feature.name}` },
          sections: [{ widgets: [...widgets, { buttonList: { buttons } }] }],
        },
      },
    ],
  };
}
