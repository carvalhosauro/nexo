// Packs the Claude Desktop extension: bun scripts/build-desktop.ts [server address]
// A running server already offers it, with its own address, at /nexo.mcpb.
import { mkdir, writeFile } from 'node:fs/promises';
import { desktopBundle } from '../src/http/plugin';

await mkdir('dist', { recursive: true });
await writeFile('dist/decision-tracker.mcpb', desktopBundle(process.argv[2]));
console.log('dist/decision-tracker.mcpb');
