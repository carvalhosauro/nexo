import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import pkg from '../../package.json';
import { createApi } from './api-client';
import { credentialsPath, fileStore } from './credentials';
import { createMcp } from './mcp';

const HELP = `decisions ${pkg.version}

  decisions login <url>   conecta este computador ao servidor
  decisions logout        encerra a sessão deste computador
  decisions mcp           servidor MCP (usado pelo Claude)`;

async function login(url: string | undefined) {
  const api = createApi({ store: fileStore(), url: url ?? configuredUrl() });
  const { verificationUrl, userCode } = await api.startSignIn();
  console.log(`Abra ${verificationUrl}\nConfira o código: ${userCode}`);
  // Ends on its own: the server refuses the code after ten minutes.
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    const person = await api.finishSignIn();
    if (person) return console.log(`Conectado como ${person.name}. (${credentialsPath()})`);
  }
}

/** An option left blank can arrive as its own placeholder. */
const configuredUrl = () => {
  const url = process.env.DECISIONS_URL?.trim();
  return url && !url.startsWith('$') ? url : undefined;
};

const [command, arg] = process.argv.slice(2);
try {
  switch (command) {
    case 'login':
      await login(arg);
      break;
    case 'logout':
      await createApi({ store: fileStore() }).signOut();
      console.log('Sessão encerrada.');
      break;
    case 'mcp': {
      const url = configuredUrl();
      await createMcp(createApi({ store: fileStore(), ...(url ? { url } : {}) })).connect(
        new StdioServerTransport(),
      );
      break;
    }
    case '--version':
      console.log(pkg.version);
      break;
    default:
      console.log(HELP);
      if (command && command !== '--help') process.exitCode = 1;
  }
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
