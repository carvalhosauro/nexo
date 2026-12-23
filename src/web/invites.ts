import { z } from 'zod';
import type { Env } from '../env';
import { parseCsv } from '../taxonomy';
import type { View } from './layout';

type Invite = { email: string; name: string };

const isEmail = (text: string) => z.email().safeParse(text.toLowerCase()).success;

/** "Ana Souza <ana@example.com>", or only the address. */
function readCell(cell: string): Invite {
  const [, name = '', email = ''] = /^(.*?)<?([^\s<>]+@[^\s<>]+)>?$/.exec(cell.trim()) ?? [];
  return { email, name: name.trim() };
}

/** One line: several addresses, or one address with the name before or after it. */
function readLine(line: string): Invite[] {
  const cells = (parseCsv(line)[0] ?? []).filter(Boolean);
  const found = cells.filter((cell) => cell.includes('@')).map(readCell);
  const beside = found.length === 1 ? cells.find((cell) => !cell.includes('@')) : undefined;
  return found.map(({ email, name }) => ({ email, name: name || beside || email }));
}

/** Why this address cannot be invited, if it cannot. */
function problemWith(view: View, env: Env, { email }: Invite): string | null {
  if (!isEmail(email)) return email;
  const domains = env.allowedDomains;
  const outside = domains.length > 0 && !domains.includes(email.split('@')[1]?.toLowerCase() ?? '');
  return outside ? view.t('people.outside', { email, domains: domains.join(', ') }) : null;
}

/** Reads a pasted or uploaded list of people, and says what in it cannot be invited. */
export function readInvites(
  view: View,
  env: Env,
  text: string,
): { invites: Invite[]; problems: string[] } {
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  const read = lines.map((line) => ({ line, found: readLine(line) }));
  // The first line may be a heading.
  const strange = read.filter((r, i) => r.found.length === 0 && (i > 0 || lines.length === 1));
  const invites = read.flatMap((r) => r.found);
  const problems = [
    ...strange.map((r) => r.line.trim()),
    ...invites.flatMap((invite) => problemWith(view, env, invite) ?? []),
  ];
  if (!invites.length && !problems.length) problems.push(view.t('people.nobody'));
  return { invites, problems };
}
