// The two event formats and their checks are adapted from Standcast (MIT).
// See THIRD_PARTY_NOTICES.md.
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  GOOGLE_CERTS,
  GOOGLE_ISSUERS,
  googleKeys,
  type KeySource,
  verifyGoogleJwt,
} from '../auth/google-jwt';
import { people } from '../db/schema';
import { getDecision } from '../decisions/read';
import { approve } from '../decisions/respond';
import { DomainError } from '../decisions/types';
import type { Deps } from '../deps';
import { type Key, t, translateError } from '../i18n';
import type { Person } from '../people';
import { decisionCard } from './cards';
import { startLink } from './link';

const CHAT_ISSUER = 'chat@system.gserviceaccount.com';
const CHAT_CERTS = `https://www.googleapis.com/service_accounts/v1/jwk/${CHAT_ISSUER}`;

type Format = 'chat' | 'addOn';
type Reply = { message: object; update?: boolean } | null;

const spaceSchema = z.object({
  name: z.string().max(200),
  type: z.string().optional(),
  spaceType: z.string().optional(),
  singleUserBotDm: z.boolean().optional(),
});
const userSchema = z.object({ name: z.string().max(200), email: z.string().optional() });
const commonSchema = z
  .object({ parameters: z.record(z.string(), z.string().max(200)).optional() })
  .optional()
  .catch(undefined);

const chatSchema = z.object({
  type: z.string(),
  space: spaceSchema,
  user: userSchema,
  common: commonSchema,
});
const payload = z.object({ space: spaceSchema.optional() }).optional();
const addOnSchema = z.object({
  commonEventObject: commonSchema,
  chat: z.object({
    user: userSchema,
    space: spaceSchema.optional(),
    messagePayload: payload,
    addedToSpacePayload: payload,
    removedFromSpacePayload: payload,
    buttonClickedPayload: payload,
  }),
});
type Event = z.output<typeof chatSchema>;

const ADD_ON_TYPES = [
  ['addedToSpacePayload', 'ADDED_TO_SPACE'],
  ['removedFromSpacePayload', 'REMOVED_FROM_SPACE'],
  ['messagePayload', 'MESSAGE'],
  ['buttonClickedPayload', 'CARD_CLICKED'],
] as const;

function readEvent(format: Format, body: unknown): Event | null {
  if (format === 'chat') return chatSchema.safeParse(body).data ?? null;
  const { data } = addOnSchema.safeParse(body);
  const found = data && ADD_ON_TYPES.find(([key]) => data.chat[key]);
  if (!found) return null;
  const { chat, commonEventObject: common } = data;
  const space = chat[found[0]]?.space ?? chat.space;
  return space ? { type: found[1], space, user: chat.user, common } : null;
}

const clickSchema = z.object({
  action: z.literal('approve'),
  decision: z.coerce.number().int().positive(),
  revision: z.coerce.number().int().positive(),
  person: z.coerce.number().int().positive(),
});

function wrap(format: Format, reply: Reply): object {
  if (!reply) return {};
  const { message, update } = reply;
  if (format === 'chat') {
    return update ? { actionResponse: { type: 'UPDATE_MESSAGE' }, ...message } : message;
  }
  const action = update ? 'updateMessageAction' : 'createMessageAction';
  return { hostAppDataAction: { chatDataAction: { [action]: { message } } } };
}

/** Events sent by Google Chat: people linking their account and pressing Approve. */
export function chatRoutes({ db, env, fetch: fetchImpl = fetch }: Deps): Hono {
  const app = new Hono();
  const { chat } = env;
  if (!chat) return app;
  const { projectNumber } = chat;
  const endpoint = `${env.publicUrl}/webhooks/google-chat`;
  const chatKeys = googleKeys(CHAT_CERTS, fetchImpl);
  const oidcKeys = googleKeys(GOOGLE_CERTS, fetchImpl);

  async function formatOf(token: string): Promise<Format | null> {
    const check = (audience: string, issuers: string[], keys: KeySource) =>
      verifyGoogleJwt(token, audience, issuers, keys);
    if (await check(projectNumber, [CHAT_ISSUER], chatKeys)) return 'chat';
    const claims = await check(endpoint, GOOGLE_ISSUERS, oidcKeys);
    const sender = `service-${projectNumber}@gcp-sa-gsuiteaddons.iam.gserviceaccount.com`;
    return claims?.email === sender && claims.email_verified === true ? 'addOn' : null;
  }

  const personOf = async (event: Event) =>
    (
      await db
        .select()
        .from(people)
        .where(and(eq(people.chatUser, event.user.name), eq(people.active, true)))
    )[0];

  async function greet(event: Event): Promise<Reply> {
    const { space, user } = event;
    const person = await personOf(event);
    const say = (key: Key, vars?: Record<string, string>) => ({
      message: { text: t(person?.lang ?? 'pt-BR', key, vars) },
    });
    const direct =
      space.spaceType === 'DIRECT_MESSAGE' || space.type === 'DM' || space.singleUserBotDm;
    if (!direct) return say('chat.useDirect');
    if (person) {
      if (person.chatSpace !== space.name) {
        await db.update(people).set({ chatSpace: space.name }).where(eq(people.id, person.id));
      }
      return say('chat.linked', { url: `${env.publicUrl}/queue` });
    }
    if (!user.email) return say('chat.noEmail');
    const token = await startLink(db, { user: user.name, space: space.name, email: user.email });
    return say('chat.link', { url: `${env.publicUrl}/chat/link?token=${token}` });
  }

  /** Approves what the card asked, and returns the card that takes its place. */
  async function approveFrom(data: z.output<typeof clickSchema>, person: Person): Promise<Reply> {
    const actor = { personId: person.id, role: person.role, via: 'chat' as const };
    const replace = async (key: Key, name = '') => {
      const d = await getDecision(db, data.decision);
      const card = decisionCard({ kind: 'approve', d, person, env, note: { key, name } });
      return { message: card, update: true };
    };
    const { replaces } = await getDecision(db, data.decision);
    if (replaces?.status === 'pending') return replace('chat.compare');
    try {
      await approve(db, actor, data.decision, data.revision);
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      if (error.code === 'stale') return replace('chat.stale');
      return { message: { text: translateError(person.lang ?? 'pt-BR', error.message) } };
    }
    return replace('chat.approvedBy', person.name);
  }

  async function click(event: Event): Promise<Reply> {
    const { data } = clickSchema.safeParse(event.common?.parameters);
    if (!data) return null;
    const person = await personOf(event);
    if (person?.id === data.person) return approveFrom(data, person);
    return { message: { text: t(person?.lang ?? 'pt-BR', 'chat.notYours') } };
  }

  app.post('/webhooks/google-chat', async (c) => {
    const token = /^Bearer (\S+)$/.exec(c.req.header('authorization') ?? '')?.[1];
    const format = token ? await formatOf(token) : null;
    if (!format) return c.body(null, 401);
    const event = readEvent(format, await c.req.json().catch(() => null));
    if (!event) return c.json({});
    switch (event.type) {
      case 'MESSAGE':
      case 'ADDED_TO_SPACE':
        return c.json(wrap(format, await greet(event)));
      case 'CARD_CLICKED':
        return c.json(wrap(format, await click(event)));
      case 'REMOVED_FROM_SPACE':
        await db
          .update(people)
          .set({ chatSpace: null })
          .where(eq(people.chatSpace, event.space.name));
    }
    return c.json({});
  });
  return app;
}
