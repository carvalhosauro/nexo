import { readdirSync, readFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { Hono } from 'hono';
import { type Files, gitRepo } from './git-repo';

const ROOT = new URL('../../', import.meta.url);
const read = (path: string): Uint8Array => new Uint8Array(readFileSync(new URL(path, ROOT)));
const json = (path: string) => JSON.parse(new TextDecoder().decode(read(path)));
const pretty = (value: unknown) => strToU8(JSON.stringify(value, null, 2));

/** The plugin as it is in this repository, knowing where its server is. */
function pluginFiles(serverUrl: string): Files {
  const names = readdirSync(new URL('plugin/', ROOT), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => `${entry.parentPath}/${entry.name}`)
    .map((path) => path.slice(path.lastIndexOf('/plugin/') + 1).replaceAll('//', '/'));
  const files = Object.fromEntries(names.map((name) => [name, read(name)]));
  const manifest = json('plugin/.claude-plugin/plugin.json');
  // The address goes straight in, so there is nothing to ask whoever installs it.
  delete manifest.userConfig;
  const mcp = json('plugin/.mcp.json');
  mcp.mcpServers.decisions.env.DECISIONS_URL = serverUrl;
  // Only a new version makes installed copies update, so it follows the content.
  const { id } = gitRepo({ ...files, address: strToU8(serverUrl) });
  manifest.version = `${manifest.version}-${id.slice(0, 8)}`;
  return {
    ...files,
    'plugin/.mcp.json': pretty(mcp),
    'plugin/.claude-plugin/plugin.json': pretty(manifest),
    '.claude-plugin/marketplace.json': read('.claude-plugin/marketplace.json'),
  };
}

/** The Claude Desktop extension. */
export function desktopBundle(serverUrl = ''): Uint8Array {
  const manifest = json('desktop/manifest.json');
  if (serverUrl) manifest.user_config.server_url.default = serverUrl;
  return zipSync({
    'manifest.json': pretty(manifest),
    'server/cli.mjs': read('plugin/dist/cli.mjs'),
  });
}

/** Hands out the plugin. It is open source and holds no secret, so nobody signs in for it. */
export function pluginRoutes(serverUrl: string): Hono {
  const app = new Hono();
  let built: ReturnType<typeof gitRepo> | undefined;
  const repo = () => {
    built ??= gitRepo(pluginFiles(serverUrl));
    return built;
  };
  const git = (what: string) => ({
    'Content-Type': `application/x-git-upload-pack-${what}`,
    'Cache-Control': 'no-cache',
  });
  app.get('/plugin.git/info/refs', (c) =>
    c.req.query('service') === 'git-upload-pack'
      ? c.body(repo().refs(), 200, git('advertisement'))
      : c.body(null, 403),
  );
  app.post('/plugin.git/git-upload-pack', async (c) => {
    const body = new Uint8Array(await c.req.arrayBuffer());
    const zipped = c.req.header('content-encoding') === 'gzip';
    const request = new TextDecoder().decode(zipped ? Bun.gunzipSync(body) : body);
    return c.body(new Uint8Array(repo().upload(request)), 200, git('result'));
  });
  app.get('/nexo.mcpb', (c) =>
    c.body(new Uint8Array(desktopBundle(serverUrl)), 200, {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': 'attachment; filename="nexo.mcpb"',
    }),
  );
  return app;
}
