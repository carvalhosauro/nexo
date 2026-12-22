import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { version } from '../../package.json';
import type { Api } from './api-client';
import { createCalls } from './mcp-calls';
import { registerReading } from './mcp-read';
import { FLOW, IMPORT, RULES } from './mcp-text';
import { registerWriting } from './mcp-write';

const ask = (request: string, flow: string) => ({
  messages: [
    {
      role: 'user' as const,
      content: { type: 'text' as const, text: `${request}\n\n${flow}\n\n${RULES}` },
    },
  ],
});

export function createMcp(api: Api): McpServer {
  const server = new McpServer(
    { name: 'decision-tracker', version: version },
    { instructions: `${RULES}\n\n${FLOW}` },
  );
  const calls = createCalls(api);
  registerReading(server, api, calls);
  registerWriting(server, api, calls);

  server.registerPrompt(
    'decisoes',
    {
      title: 'Decisões de produto',
      description: 'Consultar, registrar e fechar as decisões da feature em que você trabalha.',
      argsSchema: { feature: z.string().optional().describe('Nome da feature ou do assunto') },
    },
    ({ feature }) =>
      ask(
        `Vamos cuidar das decisões de produto${feature ? ` de "${feature}"` : ''}. Descubra em que momento estou (início, durante ou fechamento), perguntando se não der para saber, e siga o fluxo.`,
        FLOW,
      ),
  );

  server.registerPrompt(
    'importar',
    {
      title: 'Importar decisões de cards',
      description: 'Trazer do Linear, ou de outro gerenciador, o que já foi decidido.',
      argsSchema: { scope: z.string().optional().describe('Projeto ou período') },
    },
    ({ scope }) =>
      ask(
        `Vamos importar decisões de produto que já estão em cards${scope ? `, de "${scope}"` : ''}. Siga o fluxo.`,
        IMPORT,
      ),
  );

  return server;
}
