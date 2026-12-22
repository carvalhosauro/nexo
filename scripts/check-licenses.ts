import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

// Licenses that let this project ship under MIT. Anything else needs a decision.
const ALLOWED = new Set([
  '0BSD',
  'Apache-2.0',
  'BlueOak-1.0.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'CC0-1.0',
  'ISC',
  'MIT',
  'MIT-0',
  'Python-2.0',
  'Unlicense',
]);
/** Accepted one by one, with the reason. */
const EXCEPTIONS: Record<string, string> = {
  // A library loaded at run time, unmodified, that people can replace.
  '@img/sharp-libvips-': 'LGPL-3.0-or-later',
};

type Package = {
  name?: string;
  version?: string;
  license?: string | { type: string };
  /** How packages older than SPDX said it. */
  licenses?: { type: string }[];
};

async function* packages(folder: string): AsyncGenerator<Package> {
  for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory() || entry.name === '.bin') continue;
    const path = join(folder, entry.name);
    if (entry.name.startsWith('@')) {
      yield* packages(path);
      continue;
    }
    const file = Bun.file(join(path, 'package.json'));
    if (await file.exists()) yield (await file.json()) as Package;
    yield* packages(join(path, 'node_modules'));
  }
}

function licenseOf({ license, licenses }: Package): string {
  if (license) return typeof license === 'object' ? license.type : license;
  return licenses?.map((l) => l.type).join(' OR ') || 'none';
}

/** "MIT OR GPL-2.0" needs one accepted name, "MIT AND ISC" needs both. */
const accepted = (license: string) =>
  license
    .replace(/[()]/g, '')
    .split(/\s+OR\s+/)
    .some((choice) => choice.split(/\s+AND\s+/).every((name) => ALLOWED.has(name.trim())));

let count = 0;
const refused = new Set<string>();
for await (const found of packages('node_modules')) {
  count += 1;
  const { name = '?', version } = found;
  const text = licenseOf(found);
  const exception = Object.entries(EXCEPTIONS).some(([p, l]) => name.startsWith(p) && l === text);
  if (!accepted(text) && !exception) refused.add(`${name}@${version}: ${text}`);
}
for (const line of refused) console.error(line);
console.log(`${count} packages, ${refused.size} with a license to decide on`);
if (count === 0 || refused.size > 0) process.exit(1);
