import { afterAll, beforeAll, expect, test } from 'bun:test';
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadEnv } from '../src/env';

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nexo-command-'));
  await copyFile('nexo', join(dir, 'nexo'));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

async function nexo(...args: string[]) {
  const env = { ...process.env, PATH: `${join(dir, 'bin')}:${process.env.PATH}` };
  const command = ['sh', join(dir, 'nexo'), ...args];
  const run = Bun.spawn(command, { stdout: 'pipe', stderr: 'pipe', env });
  const [out, err] = await Promise.all([
    new Response(run.stdout).text(),
    new Response(run.stderr).text(),
  ]);
  return { code: await run.exited, text: out + err };
}
const settings = async () =>
  Object.fromEntries(
    (await readFile(join(dir, '.env'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );
const URL = 'https://decisoes.example.com';
const setup = (...args: string[]) => nexo('setup', '--no-start', ...args);

test('what is missing or wrong is said with the next step, and nothing is written', async () => {
  for (const [args, said] of [
    [[], '--url https://'],
    [['--url', 'http://a.example.com'], 'must start with https'],
    [['--url', `${URL}/x`, '--admin', 'a@example.com'], 'without a path'],
    [['--url', URL], '--admin'],
    [['--url', URL, '--admin', 'a@example.com', '--https', 'nginx'], 'caddy, tailscale or proxy'],
    [['--url', URL, '--admin', 'a@example.com', '--google', 'x.json'], 'domains get in'],
    [['--url', URL, '--admin', 'chefe'], 'chefe is not an e-mail'],
    [['--url', URL, '--admin', 'a@example.com', '--timezone', 'Recife'], 'not a timezone'],
    [['--url'], 'needs a value'],
  ] as const) {
    const { code, text } = await setup(...args);
    expect(code).toBe(1);
    expect(text).toContain(said);
  }
  expect(stat(join(dir, '.env'))).rejects.toThrow();
  expect((await nexo('backup')).text).toContain('./nexo setup');
});

test('setup writes what the server needs, and keeps the password when it runs again', async () => {
  expect((await setup('--url', `${URL}/`, '--admin', 'chefe@example.com')).code).toBe(0);
  const first = await settings();
  expect(first).toMatchObject({ PUBLIC_URL: URL, SITE_HOST: 'decisoes.example.com' });
  expect(first.POSTGRES_PASSWORD).toMatch(/^[0-9a-f]{48}$/);
  expect((await stat(join(dir, '.env'))).mode & 0o777).toBe(0o600);
  const env = loadEnv({ ...first, DATABASE_URL: 'postgres://x' });
  expect(env).toMatchObject({ signIn: 'link', adminEmails: ['chefe@example.com'] });
  expect((await setup('--https', 'proxy')).code).toBe(0);
  const second = await settings();
  expect(second.POSTGRES_PASSWORD).toBe(first.POSTGRES_PASSWORD ?? '');
  expect(second.COMPOSE_PROFILES).toBe('');
});

test('the Google keys come from the downloaded file, checked against the address', async () => {
  const file = join(dir, 'client.json');
  const write = (uri: string) =>
    writeFile(
      file,
      JSON.stringify({
        web: { client_id: 'id.apps', client_secret: 'very-secret', redirect_uris: [uri] },
      }),
    );
  const google = () => setup('--google', file, '--domains', 'example.com');
  await write('https://outro.example.com/auth/google/callback');
  const wrong = await google();
  expect(wrong.code).toBe(1);
  expect(wrong.text).toContain(`${URL}/auth/google/callback`);
  await write(`${URL}/auth/google/callback`);
  const right = await google();
  expect(right.code).toBe(0);
  expect(right.text).not.toContain('very-secret');
  const env = loadEnv({ ...(await settings()), DATABASE_URL: 'postgres://x' });
  expect(env.signIn).toBe('google');
  expect(env.google).toEqual({ clientId: 'id.apps', clientSecret: 'very-secret' });
});

test('restore puts back the chosen file, after saving what was there', async () => {
  // A stand-in for Docker: it dumps "now" and keeps what it is told to restore.
  await mkdir(join(dir, 'bin'), { recursive: true });
  const docker = `#!/bin/sh
case "$*" in
*"ps -q"*) [ -f '${dir}/stopped' ] || echo id ;;
*pg_dump*) printf now ;;
*"pg_restore --list"*) grep -q chosen ;;
*"pg_restore"*) cat >'${dir}/restored' ;;
esac
`;
  await writeFile(join(dir, 'bin/docker'), docker);
  await chmod(join(dir, 'bin/docker'), 0o755);
  // The check at the end would ask the real address.
  await writeFile(join(dir, 'bin/curl'), '#!/bin/sh\n');
  await chmod(join(dir, 'bin/curl'), 0o755);
  await writeFile(join(dir, 'old.dump'), 'chosen');
  expect((await nexo('restore', 'old.dump')).text).toContain('--yes');
  expect((await nexo('restore', 'gone.dump', '--yes')).text).toContain('gone.dump does not exist');
  await writeFile(join(dir, 'stopped'), '');
  expect((await nexo('backup')).text).toContain('Next: ./nexo up');
  await rm(join(dir, 'stopped'));
  expect((await nexo('restore', 'client.json', '--yes')).text).toContain('not a backup');
  const { text } = await nexo('restore', 'old.dump', '--yes');
  expect(text).toContain('Restored from old.dump');
  expect(await readFile(join(dir, 'restored'), 'utf8')).toBe('chosen');
  const saved = /Saved in (\S+)/.exec(text)?.[1] ?? '';
  expect(await readFile(join(dir, saved), 'utf8')).toBe('now');
});

test('an update leaves the new files readable for the server, which is another user', async () => {
  // A stand-in for git: it brings one file, the way a pull does.
  await writeFile(join(dir, 'bin/git'), `#!/bin/sh\ntouch '${dir}/new-file'\n`);
  await chmod(join(dir, 'bin/git'), 0o755);
  await nexo('update');
  expect((await stat(join(dir, 'new-file'))).mode & 0o044).toBe(0o044);
});
