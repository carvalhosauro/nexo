import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { $ } from 'bun';
import { unzipSync } from 'fflate';
import { Hono } from 'hono';
import { gitRepo } from '../src/http/git-repo';
import { desktopBundle, pluginRoutes } from '../src/http/plugin';

const SERVER = 'https://decisoes.example.com';
let server: ReturnType<typeof Bun.serve>;
let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'plugin-repo-'));
  const app = new Hono().route('/', pluginRoutes(SERVER));
  server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: app.fetch });
});
afterAll(async () => {
  await server.stop(true);
  await rm(dir, { recursive: true, force: true });
});

const address = () => `http://127.0.0.1:${server.port}/plugin.git`;
const git = (...args: string[]) => $`git -C ${dir} ${args}`.quiet();

test('git clones the plugin from the server, with the address filled in', async () => {
  await git('clone', address(), 'whole');
  await git('clone', '--depth', '1', address(), 'shallow');
  for (const copy of ['whole', 'shallow']) {
    await git('-C', copy, 'fsck', '--strict');
    const file = (path: string) => readFile(join(dir, copy, path), 'utf8');
    const manifest = JSON.parse(await file('plugin/.claude-plugin/plugin.json'));
    expect(manifest.userConfig).toBeUndefined();
    const mcp = JSON.parse(await file('plugin/.mcp.json'));
    expect(mcp.mcpServers.decisions.env.DECISIONS_URL).toBe(SERVER);
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+-[0-9a-f]{8}$/);
    expect(await file('plugin/dist/cli.mjs')).toBe(await readFile('plugin/dist/cli.mjs', 'utf8'));
    expect(JSON.parse(await file('.claude-plugin/marketplace.json')).plugins).toHaveLength(1);
  }
  await git('-C', 'whole', 'fetch', 'origin');
  await git('-C', 'shallow', 'fetch', '--depth', '1', 'origin');
});

test('a changed plugin is a new commit that an old copy can fetch', async () => {
  let repo = gitRepo({ 'a.txt': Buffer.from('um'), 'b/c.txt': Buffer.from('dois') });
  const first = repo.id;
  const changing = Bun.serve({
    port: 0,
    fetch: async (req) =>
      new Response(
        req.method === 'GET' ? repo.refs() : new Uint8Array(repo.upload(await req.text())),
        {
          headers: {
            'content-type': `application/x-git-upload-pack-${req.method === 'GET' ? 'advertisement' : 'result'}`,
          },
        },
      ),
  });
  await git('clone', `http://127.0.0.1:${changing.port}/x.git`, 'old');
  repo = gitRepo({ 'a.txt': Buffer.from('três') });
  expect(repo.id).not.toBe(first);
  await git('-C', 'old', 'fetch', 'origin');
  await git('-C', 'old', 'reset', '--hard', 'origin/main');
  expect(await readFile(join(dir, 'old/a.txt'), 'utf8')).toBe('três');
  await changing.stop(true);
});

test('only reading is offered', async () => {
  const res = await fetch(`${address()}/info/refs?service=git-receive-pack`);
  expect(res.status).toBe(403);
});

test('the Claude Desktop extension comes with the address too', () => {
  const files = unzipSync(desktopBundle(SERVER));
  const manifest = JSON.parse(new TextDecoder().decode(files['manifest.json']));
  expect(manifest.user_config.server_url.default).toBe(SERVER);
  expect(files['server/cli.mjs']?.length).toBeGreaterThan(1000);
});
