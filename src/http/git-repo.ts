import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';

// A read-only git repository with one commit, answered from memory. It lets people install the
// plugin from their own server, without an account anywhere else.
// Protocol: https://git-scm.com/docs/http-protocol and https://git-scm.com/docs/gitformat-pack

export type Files = Record<string, Uint8Array>;
type Kind = 'commit' | 'tree' | 'blob';
type GitObject = { kind: Kind; data: Buffer; id: Buffer };

const KINDS: Record<Kind, number> = { commit: 1, tree: 2, blob: 3 };
const FLUSH = '0000';
const REF = 'refs/heads/main';

const sha1 = (...parts: (string | Uint8Array)[]) => {
  const hash = createHash('sha1');
  for (const part of parts) hash.update(part);
  return hash.digest();
};
const object = (kind: Kind, data: Buffer): GitObject => ({
  kind,
  data,
  id: sha1(`${kind} ${data.length}\0`, data),
});

/** The folder and everything under it. The last object is the folder itself. */
function tree(files: Files): GitObject[] {
  const objects: GitObject[] = [];
  const folders = new Map<string, Files>();
  const entries: { name: string; mode: string; id: Buffer }[] = [];
  for (const [path, content] of Object.entries(files)) {
    const [name = '', ...rest] = path.split('/');
    if (rest.length > 0) {
      folders.set(name, { ...folders.get(name), [rest.join('/')]: content });
      continue;
    }
    const blob = object('blob', Buffer.from(content));
    objects.push(blob);
    entries.push({ name, mode: '100644', id: blob.id });
  }
  for (const [name, inside] of folders) {
    const below = tree(inside);
    objects.push(...below);
    entries.push({ name, mode: '40000', id: below.at(-1)?.id ?? Buffer.alloc(20) });
  }
  // Git orders folders as if their name ended in a slash.
  const order = (e: (typeof entries)[number]) => (e.mode === '40000' ? `${e.name}/` : e.name);
  entries.sort((a, b) => Buffer.compare(Buffer.from(order(a)), Buffer.from(order(b))));
  const lines = entries.flatMap((e) => [Buffer.from(`${e.mode} ${e.name}\0`), e.id]);
  return [...objects, object('tree', Buffer.concat(lines))];
}

/** The kind and size of an object, in the variable length git uses. */
function head({ kind, data }: GitObject): Buffer {
  let rest = data.length >>> 4;
  let byte = (KINDS[kind] << 4) | (data.length & 15);
  const bytes: number[] = [];
  while (rest > 0) {
    bytes.push(byte | 128);
    byte = rest & 127;
    rest >>>= 7;
  }
  return Buffer.from([...bytes, byte]);
}

function pack(objects: GitObject[]): Buffer {
  const unique = [...new Map(objects.map((o) => [o.id.toString('hex'), o])).values()];
  const start = Buffer.alloc(12);
  start.write('PACK');
  start.writeUInt32BE(2, 4);
  start.writeUInt32BE(unique.length, 8);
  const body = Buffer.concat([start, ...unique.flatMap((o) => [head(o), deflateSync(o.data)])]);
  return Buffer.concat([body, sha1(body)]);
}

const line = (text: string) => (Buffer.byteLength(text) + 4).toString(16).padStart(4, '0') + text;

export function gitRepo(files: Files) {
  const objects = tree(files);
  const root = objects.at(-1)?.id.toString('hex');
  // The same files always give the same commit, so nobody downloads them twice.
  const who = 'Nexo <nexo@localhost> 1767225600 +0000';
  const text = `tree ${root}\nauthor ${who}\ncommitter ${who}\n\nPlugin\n`;
  const commit = object('commit', Buffer.from(text));
  const id = commit.id.toString('hex');
  const packed = pack([commit, ...objects]);
  return {
    id,
    /** What the repository has: one branch. */
    refs: () =>
      line('# service=git-upload-pack\n') +
      FLUSH +
      line(`${id} HEAD\0shallow symref=HEAD:${REF} agent=nexo\n`) +
      line(`${id} ${REF}\n`) +
      FLUSH,
    /** Answers a clone or an update. Everything goes at once: it is one small commit. */
    upload(request: string): Buffer {
      const shallow = request.includes('deepen ') ? FLUSH : '';
      const done = request.includes('0009done');
      const nak = Buffer.from(shallow + (done || !shallow ? line('NAK\n') : ''));
      return done ? Buffer.concat([nak, packed]) : nak;
    },
  };
}
