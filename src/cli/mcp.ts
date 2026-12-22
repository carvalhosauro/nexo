import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { version } from '../../package.json';
import type { Api } from './api-client';
import { createCalls } from './mcp-calls';
import { registerReading } from './mcp-read';
import { FLOW, RULES } from './mcp-text';
import { registerWriting } from './mcp-write';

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
    ({ feature }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Vamos cuidar das decisões de produto${feature ? ` de "${feature}"` : ''}. Descubra em que momento estou (início, durante ou fechamento), perguntando se não der para saber, e siga o fluxo.\n\n${FLOW}\n\n${RULES}`,
          },
        },
      ],
    }),
  );

  return server;
}
