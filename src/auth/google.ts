import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { people } from '../db/schema';
import type { Env } from '../env';
import type { Person } from '../people';
import { GOOGLE_ISSUERS, type KeySource, verifyGoogleJwt } from './google-jwt';

export type Identity = { email: string; name: string };

const redirectUri = (env: Env) => `${env.publicUrl}/auth/google/callback`;

export function authUrl(env: Env, state: string, nonce: string): string {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: env.google.clientId,
    redirect_uri: redirectUri(env),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    nonce,
    prompt: 'select_account',
    ...(env.allowedDomains.length === 1 ? { hd: env.allowedDomains[0] ?? '' } : {}),
  }).toString();
  return url.toString();
}

/** Trades the code for Google's signed statement about the person. */
async function tokenFor(env: Env, code: string, fetchImpl: typeof fetch): Promise<string | null> {
  const res = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    signal: AbortSignal.timeout(10_000),
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: env.google.clientId,
      client_secret: env.google.clientSecret,
      redirect_uri: redirectUri(env),
    }),
  });
  if (!res.ok) return null;
  const { id_token: token } = (await res.json()) as { id_token?: string };
  return token ?? null;
}

/** Trades the code for an identity, or null when Google or our rules refuse it. */
export async function identify(
  env: Env,
  keys: KeySource,
  code: string,
  nonce: string,
  fetchImpl: typeof fetch,
): Promise<Identity | null> {
  const token = await tokenFor(env, code, fetchImpl);
  if (!token) return null;
  const claims = await verifyGoogleJwt(token, env.google.clientId, GOOGLE_ISSUERS, keys);
  if (claims?.nonce !== nonce || claims.email_verified !== true) return null;
  const email = String(claims.email).toLowerCase();
  const domain = email.split('@')[1] ?? '';
  if (!env.allowedDomains.includes(domain)) return null;
  // Anyone can open a consumer account with a company address; only hd proves Workspace.
  if (domain !== 'gmail.com' && claims.hd !== domain) return null;
  return { email, name: String(claims.name || email) };
}

/** Finds or creates the person. Null when they were deactivated. */
export async function admit(db: Db, env: Env, who: Identity): Promise<Person | null> {
  const admin = env.adminEmails.includes(who.email);
  await db
    .insert(people)
    .values({ ...who, role: admin ? 'admin' : env.defaultRole })
    .onConflictDoNothing();
  if (admin) await db.update(people).set({ role: 'admin' }).where(eq(people.email, who.email));
  // Invited by address only: now we know the name.
  await db
    .update(people)
    .set({ name: who.name })
    .where(and(eq(people.email, who.email), eq(people.name, who.email)));
  const [person] = await db.select().from(people).where(eq(people.email, who.email));
  return person?.active ? person : null;
}
