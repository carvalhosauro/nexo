import { afterAll, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { unzipSync } from 'fflate';
import pkg from '../package.json';
import { desktopBundle } from '../src/http/plugin';
import { removeTempDirs, tempDir } from './temp-dir';

afterAll(removeTempDirs);

const json = async (path: string) => JSON.parse(await readFile(path, 'utf8'));

test('every manifest carries the version of the package', async () => {
  const [market, plugin, desktop] = await Promise.all(
    [
      '.claude-plugin/marketplace.json',
      'plugin/.claude-plugin/plugin.json',
      'desktop/manifest.json',
    ].map(json),
  );
  expect(plugin.version).toBe(pkg.version);
  expect(desktop.version).toBe(pkg.version);
  expect(market.plugins).toMatchObject([{ name: plugin.name, source: './plugin' }]);
});

test('the plugin runs the bundled server', async () => {
  const { mcpServers } = await json('plugin/.mcp.json');
  const [server] = Object.values(mcpServers) as { command: string; args: string[] }[];
  expect(server?.command).toBe('node');
  // Claude Code silently leaves the server out when a required option has no value.
  const { userConfig } = await json('plugin/.claude-plugin/plugin.json');
  expect(userConfig.server_url).toMatchObject({ default: '' });
  expect(userConfig.server_url.required).toBeUndefined();
  // biome-ignore lint/suspicious/noTemplateCurlyInString: filled in by Claude Code
  expect(server?.args).toEqual(['${CLAUDE_PLUGIN_ROOT}/dist/cli.mjs', 'mcp']);
});

test('the committed bundle matches the source', async () => {
  const out = join(await tempDir(), 'cli.mjs');
  const [cmd = '', ...args] = pkg.scripts['build:cli']
    .split(' ')
    .map((a) => (a.startsWith('--outfile=') ? `--outfile=${out}` : a));
  expect(await Bun.spawn([cmd, ...args], { stdout: 'ignore', stderr: 'ignore' }).exited).toBe(0);
  expect((await readFile(out, 'utf8')) === (await readFile('plugin/dist/cli.mjs', 'utf8'))).toBe(
    true,
  );
});

test('the session hook prints one short instruction and touches nothing', async () => {
  const source = await readFile('plugin/hooks/session-start.mjs', 'utf8');
  expect(source).not.toMatch(/fetch|import|require/);
  const { hooks } = await json('plugin/hooks/hooks.json');
  const { command } = hooks.SessionStart[0].hooks[0];
  expect(command).toContain('session-start.mjs');
  const run = Bun.spawn(['node', 'plugin/hooks/session-start.mjs'], { stdout: 'pipe' });
  const text = await new Response(run.stdout).text();
  expect(await run.exited).toBe(0);
  expect(text).toContain('find_related e espere a resposta antes de editar');
  expect(text.length).toBeLessThan(600);
});

test('the skills only name tools that exist, and the bundle offers them under Node', async () => {
  const client = new Client({ name: 'test', version: '0' });
  const env = { PATH: process.env.PATH ?? '', XDG_CONFIG_HOME: tmpdir() };
  await client.connect(
    new StdioClientTransport({ command: 'node', args: ['plugin/dist/cli.mjs', 'mcp'], env }),
  );
  const tools = (await client.listTools()).tools.map((t) => t.name);
  await client.close();
  const fields = [
    'confirmed_by_user',
    'not_similar',
    'not_duplicate',
    'depends_on',
    'conflicts_with',
  ];
  for (const name of ['decisoes', 'importar']) {
    const skill = await readFile(`plugin/skills/${name}/SKILL.md`, 'utf8');
    const named = [...skill.matchAll(/`([a-z]+_[a-z_]+)`/g)].map((m) => m[1] ?? '');
    expect(named.length).toBeGreaterThan(4);
    expect(named.filter((n) => !tools.includes(n) && !fields.includes(n))).toEqual([]);
  }
});

test('the plugin ships the import skill', async () => {
  const skill = await readFile('plugin/skills/importar/SKILL.md', 'utf8');
  const [, head = ''] = skill.split('---');
  expect(head).toContain('name: importar');
  expect(head).toMatch(/description: .*cards.*Linear/);
});

test('the desktop bundle holds its manifest and the same server', async () => {
  const files = unzipSync(desktopBundle());
  expect(Object.keys(files).sort()).toEqual(['manifest.json', 'server/cli.mjs']);
  const manifest = JSON.parse(new TextDecoder().decode(files['manifest.json']));
  expect(files[manifest.server.entry_point]).toEqual(
    new Uint8Array(await readFile('plugin/dist/cli.mjs')),
  );
  expect(manifest.user_config.server_url.required).toBe(true);
});
