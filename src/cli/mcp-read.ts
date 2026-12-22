import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { DecisionSummary } from '../decisions/lists';
import type { DecisionView } from '../decisions/read';
import { type Api, ApiError, type SignIn } from './api-client';
import type { Calls } from './mcp-calls';
import { notice, reply, untrusted, withNotice } from './mcp-text';

/** Tools that sign in and look things up. */
export function registerReading(server: McpServer, api: Api, calls: Calls): void {
  const { guard, read, context } = calls;

  server.registerTool(
    'sign_in',
    {
      description:
        'Conecta à base de decisões. A primeira chamada devolve um link e um código para a pessoa confirmar no navegador; chame de novo depois que ela confirmar.',
      inputSchema: {
        url: z.string().optional().describe('Endereço do servidor, se ainda não configurado.'),
      },
    },
    ({ url }) =>
      guard(false, async () => {
        const ask = ({ verificationUrl, userCode }: SignIn) =>
          reply(
            `Peça à pessoa para abrir ${verificationUrl}, conferir se o código é ${userCode} e confirmar. Depois chame sign_in de novo.`,
          );
        const waiting = api.signingIn();
        if (!waiting || url) return ask(await api.startSignIn(url));
        try {
          const person = await api.finishSignIn();
          return person ? reply(`Conectado.\n${untrusted({ name: person.name })}`) : ask(waiting);
        } catch (error) {
          // The code expired: the next call starts over.
          if (error instanceof ApiError && error.certain) api.cancelSignIn();
          throw error;
        }
      }),
  );

  const readOnly = { annotations: { readOnlyHint: true } };
  const status = z.enum(['open', 'awaiting', 'contested', 'in_force', 'superseded', 'revoked']);

  server.registerTool(
    'search_decisions',
    {
      description:
        'Busca decisões por texto, número (D-12) ou filtros. match "meaning" é só semelhança de assunto: confira antes de usar.',
      inputSchema: {
        q: z.string().optional(),
        areaId: z.number().int().optional(),
        featureId: z.number().int().optional(),
        personId: z.number().int().optional(),
        status: z.array(status).optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
      ...readOnly,
    },
    (args) =>
      read(async () => {
        const query = new URLSearchParams();
        for (const [k, v] of Object.entries(args)) if (v !== undefined) query.set(k, String(v));
        const found = await api.call<{ decisions: DecisionSummary[] }>(
          'GET',
          `/decisions?${query}`,
        );
        return { decisions: found.decisions.map(withNotice) };
      }),
  );

  server.registerTool(
    'get_decision',
    {
      description: 'Uma decisão completa: texto atual, histórico, aprovações, ligações e links.',
      inputSchema: { number: z.number().int().positive() },
      ...readOnly,
    },
    ({ number }) =>
      read(async () => {
        const d = await api.call<DecisionView>('GET', `/decisions/${number}`);
        const pending = d.pendingApprovers.map((p) => p.name);
        const current = d.replacedBy?.number;
        return { notice: notice({ status: d.status, pending, current }), ...d };
      }),
  );

  server.registerTool(
    'find_related',
    {
      description:
        'Decisões que podem valer para um trabalho novo ou entrar em conflito com ele: todas da feature e as parecidas. Você aponta, a pessoa julga.',
      inputSchema: {
        text: z.string().min(1).describe('O que vai ser feito ou decidido, em uma ou duas frases.'),
        featureId: z.number().int().optional(),
      },
      ...readOnly,
    },
    (args) =>
      read(async () => {
        const found = await api.call<{ decisions: DecisionSummary[] }>('POST', '/related', args);
        return { decisions: found.decisions.map(withNotice) };
      }),
  );

  server.registerTool(
    'list_context',
    {
      description: 'Áreas, features (com nomes antigos) e pessoas, com os ids que as outras pedem.',
      inputSchema: {},
      ...readOnly,
    },
    () => read(context),
  );
}
