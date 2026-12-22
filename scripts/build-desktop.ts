// Packs the Claude Desktop extension: bun scripts/build-desktop.ts
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { zipSync } from 'fflate';

export async function bundle(): Promise<Uint8Array> {
  return zipSync({
    'manifest.json': new Uint8Array(await readFile('desktop/manifest.json')),
    'server/cli.mjs': new Uint8Array(await readFile('plugin/dist/cli.mjs')),
  });
}

if (import.meta.main) {
  await mkdir('dist', { recursive: true });
  await writeFile('dist/decision-tracker.mcpb', await bundle());
  console.log('dist/decision-tracker.mcpb');
}
