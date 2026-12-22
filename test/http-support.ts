import type { Hono } from 'hono';
import { createSession } from '../src/auth/sessions';
import type { Db } from '../src/db/client';
import { type Env, loadEnv } from '../src/env';
import { createApp } from '../src/http/app';

export const BASE = 'http://localhost:3000';

export const testEnv = (over: Record<string, string> = {}): Env =>
  loadEnv({
    DATABASE_URL: 'postgres://unused',
    PUBLIC_URL: BASE,
    GOOGLE_CLIENT_ID: 'client-id',
    GOOGLE_CLIENT_SECRET: 'client-secret',
    ALLOWED_DOMAINS: 'example.com',
    ADMIN_EMAILS: 'chefe@example.com',
    ...over,
  });

export const testApp = (db: Db, over: Partial<Parameters<typeof createApp>[0]> = {}): Hono =>
  createApp({ db, env: testEnv(), embedder: null, ...over });

/** Calls the JSON API as a person's agent. */
export async function agentClient(app: Hono, db: Db, personId: number) {
  const token = await createSession(db, personId, 'cli');
  return async (method: string, path: string, body?: unknown, headers = {}) => {
    const res = await app.request(`${BASE}/api/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    // biome-ignore lint/suspicious/noExplicitAny: test helper over arbitrary JSON
    return { status: res.status, body: (await res.json()) as any };
  };
}

/** Browses as a signed-in person. */
export async function webClient(app: Hono, db: Db, personId: number) {
  const cookie = `dt_session=${await createSession(db, personId, 'web')}`;
  return {
    get: (path: string, headers = {}) =>
      app.request(`${BASE}${path}`, { headers: { cookie, ...headers } }),
    post: (path: string, form: Record<string, string | string[]> = {}, headers = {}) => {
      const body = new URLSearchParams();
      for (const [k, v] of Object.entries(form)) for (const x of [v].flat()) body.append(k, x);
      return app.request(`${BASE}${path}`, {
        method: 'POST',
        headers: { cookie, origin: BASE, ...headers },
        body,
      });
    },
  };
}
