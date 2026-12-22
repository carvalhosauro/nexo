import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { DecisionView } from '../decisions/read';
import type { Saved } from '../decisions/records';
import type { Status } from '../decisions/types';
import { type Api, ApiError } from './api-client';
import { type Calls, confirmation, draftShape } from './mcp-calls';
import { reply, untrusted } from './mcp-text';

type Recorded = Saved & { url: string };
type Existing = { number: number; title: string; status: Status; url: string };

const notDuplicate = z
  .boolean()
  .default(false)
  .describe(
    'true somente depois que a pessoa viu a decisão que já cita o mesmo card e confirmou que esta é outra.',
  );

/** Tools that change something. Each one needs the person's confirmation. */
export function registerWriting(server: McpServer, api: Api, calls: Calls): void {
  const { write, save } = calls;

  /** Records a new decision, unless another one already cites the same card. */
  async function record(path: string, body: object, confirmedRepeat: boolean) {
    const answer = await api.call<Recorded | { already: Existing[] }>('POST', path, {
      ...body,
      confirmedRepeat,
    });
    if (!('already' in answer)) return answer;
    const numbers = answer.already.map((d) => `D-${d.number}`).join(', ');
    throw new ApiError(
      `Este card já está na ${numbers}:\n${untrusted(answer.already)}\nMostre à pessoa e pergunte se é a mesma decisão. Só repita com not_duplicate: true se ela disser que é outra.`,
    );
  }

  server.registerTool(
    'create_feature',
    {
      description:
        'Cria uma feature. Se houver parecidas, devolve similar sem criar: pergunte à pessoa se é uma delas e só repita com not_similar: true se não for.',
      inputSchema: {
        areaId: z.number().int(),
        name: z.string(),
        not_similar: z.boolean().default(false),
        ...confirmation,
      },
    },
    (args) =>
      write(args, async () => {
        const { areaId, name, not_similar: different } = args;
        const body = { areaId, name, confirmed: different };
        return reply(untrusted(await api.call('POST', '/features', body)));
      }),
  );

  server.registerTool(
    'save_decision',
    {
      description:
        'Registra uma decisão. Com number e baseRevisionId (de get_decision), corrige uma que ainda não vale ou completa o porquê: nesse caso envie todos os campos de novo. Para mudar uma decisão vigente use supersede_decision.',
      inputSchema: {
        ...draftShape,
        number: z.number().int().positive().optional(),
        baseRevisionId: z.number().int().positive().optional(),
        not_duplicate: notDuplicate,
        ...confirmation,
      },
    },
    ({ number, baseRevisionId, not_duplicate, confirmed_by_user, ...args }) =>
      write({ confirmed_by_user }, () =>
        save(args, async (body) => {
          if (number === undefined) return record('/decisions', body, not_duplicate);
          if (baseRevisionId === undefined) {
            throw new ApiError('Para corrigir, envie também baseRevisionId, de get_decision.');
          }
          const old = await api.call<DecisionView>('GET', `/decisions/${number}`);
          const onlyRationale =
            old.status === 'in_force' &&
            args.rationale !== null &&
            args.title === old.current.title &&
            args.choice === old.current.choice;
          return onlyRationale
            ? api.call('POST', `/decisions/${number}/rationale`, {
                rationale: args.rationale,
                baseRevisionId,
              })
            : api.call('PUT', `/decisions/${number}`, { ...body, baseRevisionId });
        }),
      ),
  );

  server.registerTool(
    'supersede_decision',
    {
      description:
        'Propõe uma decisão que substitui outra vigente. A antiga continua valendo até os aprovadores da nova e quem aprovou a antiga concordarem.',
      inputSchema: {
        replaces: z.number().int().positive().describe('Número da decisão vigente.'),
        ...draftShape,
        not_duplicate: notDuplicate,
        ...confirmation,
      },
    },
    ({ replaces, not_duplicate, confirmed_by_user, ...args }) =>
      write({ confirmed_by_user }, () =>
        save(args, (body) => record(`/decisions/${replaces}/supersede`, body, not_duplicate)),
      ),
  );

  server.registerTool(
    'propose_revocation',
    {
      description:
        'Pede para encerrar uma decisão vigente sem substituta. Quem a aprovou precisa concordar.',
      inputSchema: {
        number: z.number().int().positive(),
        reason: z.string().min(1),
        ...confirmation,
      },
    },
    (args) =>
      write(args, async () => {
        const { number, reason } = args;
        return reply(
          untrusted(await api.call('POST', `/decisions/${number}/revocation`, { reason })),
        );
      }),
  );

  server.registerTool(
    'link_decision',
    {
      description:
        'Liga uma decisão a outra (depends_on, conflicts_with: informe to) ou a um endereço (pr, card, doc: informe url).',
      inputSchema: {
        number: z.number().int().positive(),
        kind: z.enum(['depends_on', 'conflicts_with', 'pr', 'card', 'doc']),
        to: z.number().int().positive().optional(),
        url: z.string().optional(),
        ...confirmation,
      },
    },
    (args) =>
      write(args, async () => {
        const { number, kind, to, url } = args;
        const between = kind === 'depends_on' || kind === 'conflicts_with';
        if (between ? to === undefined : url === undefined) {
          throw new ApiError(`${kind} precisa de ${between ? 'to' : 'url'}.`);
        }
        const body = between ? { kind, to } : { kind, url };
        return reply(untrusted(await api.call('POST', `/decisions/${number}/links`, body)));
      }),
  );
}
