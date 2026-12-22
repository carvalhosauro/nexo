import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export type Credentials = { url: string; token: string };
export type Store = {
  read(): Promise<Credentials | null>;
  write(value: Credentials): Promise<void>;
  clear(): Promise<void>;
};

export const credentialsPath = () =>
  join(
    process.env.XDG_CONFIG_HOME || join(homedir(), '.config'),
    'decision-tracker',
    'credentials.json',
  );

/** A file only its owner can read. */
export function fileStore(file = credentialsPath()): Store {
  return {
    async read() {
      try {
        const value = JSON.parse(await readFile(file, 'utf8')) as Partial<Credentials>;
        return value.url && value.token ? { url: value.url, token: value.token } : null;
      } catch {
        return null;
      }
    },
    async write(value) {
      await mkdir(dirname(file), { recursive: true, mode: 0o700 });
      const temp = `${file}.${process.pid}`;
      await writeFile(temp, JSON.stringify(value), { mode: 0o600 });
      await chmod(temp, 0o600);
      await rename(temp, file);
    },
    clear: () => rm(file, { force: true }),
  };
}
