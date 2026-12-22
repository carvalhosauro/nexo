import { z } from 'zod';
import { draftSchema } from '../decisions/draft';
import type { Saved } from '../decisions/records';
import type { Context } from '../taxonomy';
import { type Api, ApiError } from './api-client';
import { reply, untrusted } from './mcp-text';

const personRef = z
  .union([z.number().int(), z.string()])
  .describe('Id da pessoa em list_context. Um nome é recusado com a lista de pessoas parecidas.');

export const confirmation = {
  confirmed_by_user: z
    .boolean()
    .optional()
    .describe('true somente depois que a pessoa leu o texto final e confirmou.'),
};

const { choice, rationale, before, decidedOn } = draftSchema.shape;
export const draftShape = {
  ...draftSchema.shape,
  choice: choice.describe('O que foi escolhido. null se ainda está em aberto.'),
  rationale: rationale.describe('Por quê, nas palavras de quem decidiu. null se não se sabe.'),
  before: before.describe('Como era antes.'),
  decidedOn: decidedOn.describe('Quando foi decidido, se diferente de hoje. Mês basta.'),
  decidedBy: z
    .union([z.object({ personId: personRef }), z.object({ name: z.string() })])
    .nullish()
    .describe('Quem decidiu. Use name só para quem não está em list_context.'),
  approverIds: z.array(personRef).default([]).describe('Quem precisa aprovar.'),
  participantIds: z.array(personRef).default([]).describe('Quem participou e deve estar ciente.'),
};
type DraftArgs = z.output<z.ZodObject<typeof draftShape>>;

type Result = ReturnType<typeof reply>;
export type Calls = ReturnType<typeof createCalls>;

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** What every tool shares: failures in words, confirmation before writing, people by id. */
export function createCalls(api: Api) {
  /** Turns failures into an answer that says whether anything was saved. */
  async function guard(writes: boolean, run: () => Promise<Result>): Promise<Result> {
    try {
      return await run();
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (!writes) return reply(error.message, true);
      const outcome = error.certain
        ? 'Nada foi gravado.'
        : 'Não dá para saber se foi gravado. Repita a mesma chamada com o mesmo texto: isso não duplica.';
      return reply(`${outcome} ${error.message}`, true);
    }
  }
  const read = (run: () => Promise<unknown>) =>
    guard(false, async () => reply(untrusted(await run())));
  const write = (args: { confirmed_by_user?: boolean }, run: () => Promise<Result>) =>
    args.confirmed_by_user === true
      ? guard(true, run)
      : Promise.resolve(
          reply(
            'Nada foi gravado. Mostre o texto final à pessoa e peça confirmação; só então chame de novo com confirmed_by_user: true.',
            true,
          ),
        );

  const context = () => api.call<Context>('GET', '/context');

  /** Replaces nothing: a name is an error that helps the agent ask which person it is. */
  function idOf(ref: number | string, people: Context['people']): number {
    const id = Number(ref);
    if (Number.isInteger(id) && people.some((p) => p.id === id)) return id;
    const words = fold(String(ref)).split(/\s+/).filter(Boolean);
    const near = people.filter((p) => {
      const text = fold(`${p.name} ${p.email}`);
      return words.some((w) => text.includes(w));
    });
    const list = near.length
      ? `Pode ser: ${untrusted(near)}\nPergunte qual é e use o id.`
      : 'Ninguém parecido. Veja list_context.';
    throw new ApiError(`"${fold(String(ref)).slice(0, 80)}" não é o id de uma pessoa. ${list}`);
  }

  async function save(
    args: DraftArgs,
    send: (body: object) => Promise<Saved & { url: string }>,
  ): Promise<Result> {
    const { people } = await context();
    const id = (ref: number | string) => idOf(ref, people);
    const { decidedBy } = args;
    const body = {
      ...args,
      approverIds: args.approverIds.map(id),
      participantIds: args.participantIds.map(id),
      decidedBy:
        decidedBy && 'personId' in decidedBy ? { personId: id(decidedBy.personId) } : decidedBy,
    };
    const saved = await send(body);
    const nameOf = (personId: number) => people.find((p) => p.id === personId)?.name ?? '';
    const who =
      body.decidedBy && 'personId' in body.decidedBy
        ? [nameOf(body.decidedBy.personId)]
        : body.decidedBy
          ? [body.decidedBy.name]
          : body.approverIds.map(nameOf);
    const pending = args.choice !== null && args.rationale === null;
    return reply(
      untrusted({
        ...saved,
        rationale: args.rationale === null ? 'pending' : 'recorded',
        ...(pending ? { whoShouldAnswer: who } : {}),
      }),
    );
  }

  return { guard, read, write, context, save };
}
