import { type Context, Hono, type MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { confirmDevice } from '../auth/device';
import { admit, authUrl, type Identity, identify } from '../auth/google';
import { GOOGLE_CERTS, googleKeys } from '../auth/google-jwt';
import { createSession, endSession, newToken, readSession } from '../auth/sessions';
import { type Actor, DomainError } from '../decisions/types';
import type { Env } from '../env';
import type { Deps } from '../http/app';
import type { Person } from '../people';

export type WebVars = { Variables: { person: Person; actor: Actor } };

const SESSION = 'dt_session';
const FLOW = 'dt_oauth';

const cookie = (env: Env, maxAge: number) =>
  ({
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    secure: env.publicUrl.startsWith('https:'),
    maxAge,
  }) as const;

/** Only paths of this site, so a link cannot send people elsewhere after sign-in. */
const localPath = (to: string | undefined) => (to && /^\/(?![/\\])[^\\]*$/.test(to) ? to : '/');

export const requireSession =
  ({ db }: Deps): MiddlewareHandler<WebVars> =>
  async (c, next) => {
    const session = await readSession(db, getCookie(c, SESSION) ?? '');
    if (session?.kind !== 'web') {
      const url = new URL(c.req.url);
      const to = c.req.method === 'GET' ? url.pathname + url.search : '/';
      return c.redirect(`/login?to=${encodeURIComponent(to)}`);
    }
    const { person } = session;
    c.set('person', person);
    c.set('actor', { personId: person.id, role: person.role, via: 'web' });
    return next();
  };

export function authRoutes(deps: Deps): Hono {
  const { db, env, fetch: fetchImpl = fetch } = deps;
  const app = new Hono();
  const keys = googleKeys(GOOGLE_CERTS, fetchImpl);

  async function finish(c: Context, who: Identity | null, to: string) {
    const person = who && (await admit(db, env, who));
    if (!person) throw new DomainError('forbidden', 'Esta conta não tem acesso');
    setCookie(c, SESSION, await createSession(db, person.id, 'web'), cookie(env, 30 * 86_400));
    return c.redirect(localPath(to));
  }

  app.get('/login', (c) => {
    const to = localPath(c.req.query('to'));
    return c.html(
      <main>
        <h1>Decision Tracker</h1>
        {env.devLogin ? (
          <form method="post" action="/auth/dev">
            <input type="hidden" name="to" value={to} />
            <input type="email" name="email" required aria-label="E-mail" />
            <button type="submit">Entrar</button>
          </form>
        ) : (
          <a href={`/auth/google?to=${encodeURIComponent(to)}`}>Entrar com Google</a>
        )}
      </main>,
    );
  });

  app.get('/auth/google', (c) => {
    const [state, nonce] = [newToken(), newToken()];
    const flow = JSON.stringify({ state, nonce, to: localPath(c.req.query('to')) });
    setCookie(c, FLOW, flow, cookie(env, 600));
    return c.redirect(authUrl(env, state, nonce));
  });

  app.get('/auth/google/callback', async (c) => {
    const flow = JSON.parse(getCookie(c, FLOW) ?? '{}') as Record<string, string | undefined>;
    deleteCookie(c, FLOW, { path: '/' });
    const code = c.req.query('code');
    const valid = flow.state && flow.nonce && flow.state === c.req.query('state');
    const who = valid && code ? await identify(env, keys, code, flow.nonce ?? '', fetchImpl) : null;
    return finish(c, who, flow.to ?? '/');
  });

  if (env.devLogin) {
    app.post('/auth/dev', async (c) => {
      const form = await c.req.parseBody();
      const email = String(form.email).trim().toLowerCase();
      return finish(c, { email, name: email.split('@')[0] ?? email }, String(form.to));
    });
  }

  app.post('/auth/logout', async (c) => {
    await endSession(db, getCookie(c, SESSION) ?? '');
    deleteCookie(c, SESSION, { path: '/' });
    return c.redirect('/login');
  });

  const device = new Hono<WebVars>();
  device.use(requireSession(deps));
  device.get('/', (c) => {
    const code = (c.req.query('code') ?? '').slice(0, 20);
    return c.html(
      <main>
        <h1>Conectar o Claude</h1>
        <p>
          Confirme apenas se você acabou de pedir para conectar e o código é o mesmo que o Claude
          mostrou.
        </p>
        <form method="post" action="/device">
          <input name="code" value={code} required aria-label="Código" />
          <button type="submit">Conectar</button>
        </form>
      </main>,
    );
  });
  device.post('/', async (c) => {
    const form = await c.req.parseBody();
    await confirmDevice(db, String(form.code), c.get('person').id);
    return c.html(<main>Pronto. Volte para o Claude.</main>);
  });
  app.route('/device', device);
  return app;
}
