import { beforeAll, expect, test } from 'bun:test';
import type { Db } from '../src/db/client';
import { approve } from '../src/decisions/respond';
import { createDecision } from '../src/decisions/write';
import { testApp, webClient } from './http-support';
import { actorOf, draft, makeFeature, makePerson, testDb } from './support';

type Person = Awaited<ReturnType<typeof makePerson>>;
let db: Db;
let ana: Person;
let beto: Person;
let web: Awaited<ReturnType<typeof webClient>>;

beforeAll(async () => {
  db = await testDb();
  ana = await makePerson(db, { name: 'Ana Souza', lang: 'pt-BR' });
  beto = await makePerson(db, { name: 'Beto Lima', lang: 'pt-BR' });
  web = await webClient(testApp(db), db, ana.id);
}, 120_000);

async function record() {
  const { id } = await makeFeature(db);
  return createDecision(db, actorOf(ana), draft({ approverIds: [ana.id, beto.id], featureId: id }));
}
const html = async (path: string) => (await web.get(path)).text();

test('after an answer, the page says what it was and which line is yours', async () => {
  const d = await record();
  await approve(db, actorOf(ana), d.number, d.revisionId);
  const page = await html(`/d/${d.number}?done=done.approved`);
  expect(page).toContain('<article class="decision" data-done="approved">');
  expect(page.match(/<li class="face [^"]*\byou\b/g)).toHaveLength(1);
  expect(/<li class="face good you">[\s\S]*?<\/li>/.exec(page)?.[0]).toContain('Ana Souza');
  expect(await html(`/d/${d.number}`)).not.toContain('data-done');
  expect(await html(`/d/${d.number}?done=%22%3E`)).not.toContain('data-done');
});

test('the script that joins two pages runs before the first paint', async () => {
  const page = await html('/');
  expect(page).toMatch(/<script src="\/travel\.js\?v=[a-z0-9]+"><\/script>/);
  expect(page).toContain('<link rel="expect" href="#content" blocking="render"/>');
});

test('styles and scripts are kept by the browser only at their exact address', async () => {
  const url = /"(\/styles\.css\?v=[a-z0-9]+)"/.exec(await html('/'))?.[1] ?? '';
  const kept = async (path: string) => (await web.get(path)).headers.get('cache-control');
  expect(await kept(url)).toBe('public, max-age=31536000, immutable');
  expect(await kept('/styles.css?v=old')).toBe('public, max-age=300');
});

test('every month has its figure ready to show', async () => {
  await record();
  const chart = /<svg class="months"[\s\S]*?<\/svg>\s*<\/div>/.exec(await html('/'))?.[0] ?? '';
  expect(chart.match(/class="value/g)).toHaveLength(12);
  expect(chart).toContain('class="value quiet"');
});
