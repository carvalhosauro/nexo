import { type Context, Hono, type MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { confirmDevice } from '../auth/device';
import { admit, authUrl, type Identity, identify } from '../auth/google';
import { GOOGLE_CERTS, googleKeys } from '../auth/google-jwt';
import { createSession, endSession, keepSession, newToken, readSession } from '../auth/sessions';
import { countQueue, myQueue } from '../decisions/lists';
import { type Actor, DomainError } from '../decisions/types';
import type { Deps } from '../deps';
import type { Env } from '../env';
import type { Person } from '../people';
import { Icon } from './icon';
import { asset, Brand, document, LanguageButton, Layout, makeView, type View } from './layout';

export type WebVars = { Variables: { person: Person; actor: Actor; view: View } };

export const SESSION = 'dt_session';
const FLOW = 'dt_oauth';
const WEB_SECONDS = 30 * 86_400;

const cookie = (env: Env, maxAge: number) =>
  ({
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    secure: env.publicUrl.startsWith('https:'),
    maxAge,
  }) as const;

export function rememberLanguage(c: Context, env: Env, value: unknown) {
  const lang = value === 'en' ? 'en' : 'pt-BR';
  setCookie(c, 'nexo_lang', lang, cookie(env, 365 * 86_400));
  return lang;
}

/** Only paths of this site, so a link cannot send people elsewhere after sign-in. */
export function localPath(to: string | undefined): string {
  // Read the way a browser would: it drops tabs and turns backslashes around.
  const here = 'http://here.invalid';
  const url = URL.parse(to ?? '/', here);
  const inside = url?.origin === here && !url.pathname.startsWith('//');
  return inside ? url.pathname + url.search : '/';
}

/** Starts the session. The first time, people land on the first steps. */
export async function signIn(
  c: Context,
  { db, env }: Pick<Deps, 'db' | 'env'>,
  person: Person,
  to: string,
) {
  setCookie(c, SESSION, await createSession(db, person.id, 'web'), cookie(env, WEB_SECONDS));
  const target = localPath(to);
  // A link someone sent goes first: they came for that.
  return c.redirect(target === '/' && !person.welcomedAt ? '/welcome' : target);
}

export const requireSession =
  ({ db, env }: Deps): MiddlewareHandler<WebVars> =>
  async (c, next) => {
    const token = getCookie(c, SESSION) ?? '';
    const session = await readSession(db, token);
    if (session?.kind !== 'web') {
      const url = new URL(c.req.url);
      const to = c.req.method === 'GET' ? url.pathname + url.search : '/';
      return c.redirect(`/login?to=${encodeURIComponent(to)}`);
    }
    const { person } = session;
    // With Google, signing in again proves the account still exists. A link would have to be asked for.
    if (env.signIn === 'link' && (await keepSession(db, token, session))) {
      setCookie(c, SESSION, token, cookie(env, WEB_SECONDS));
    }
    c.set('person', person);
    c.set('actor', { personId: person.id, role: person.role, via: 'web' });
    const waiting = c.req.method === 'GET' ? countQueue(await myQueue(db, person.id)) : 0;
    c.set(
      'view',
      makeView(c, { person, timezone: env.timezone, waiting, links: env.signIn === 'link' }),
    );
    return next();
  };

export function authRoutes(deps: Deps): Hono {
  const { db, env, fetch: fetchImpl = fetch } = deps;
  const app = new Hono();
  const keys = googleKeys(GOOGLE_CERTS, fetchImpl);

  async function finish(c: Context, who: Identity | null, to: string) {
    const person = who && (await admit(db, env, who));
    if (!person) throw new DomainError('forbidden', 'Esta conta não tem acesso');
    return signIn(c, deps, person, to);
  }

  app.get('/login', (c) => {
    const to = localPath(c.req.query('to'));
    const view = makeView(c, { timezone: env.timezone });
    const { t } = view;
    return c.html(
      document(
        <Layout view={view} title={t('login.title')}>
          <div class="login-top">
            <Brand view={view} />
            <form method="post" action="/login/lang">
              <input type="hidden" name="to" value={to} />
              <LanguageButton view={view} />
            </form>
          </div>
          <section class="login-box">
            <h1>{t('login.heading')}</h1>
            <p>{t('login.hint')}</p>
            {env.devLogin ? (
              <form method="post" action="/auth/dev">
                <input type="hidden" name="to" value={to} />
                <label class="field">
                  <span>{t('login.email')}</span>
                  <span class="email-field">
                    <Icon name="email" />
                    <input
                      type="email"
                      name="email"
                      required
                      autocomplete="email"
                      placeholder={t('login.placeholder')}
                    />
                  </span>
                </label>
                <button type="submit">
                  {t('login.title')} <Icon name="arrow" />
                </button>
                <small>
                  <Icon name="dev" />
                  {t('login.dev')}
                </small>
              </form>
            ) : env.signIn === 'link' ? (
              <p class="notice">{t('login.link')}</p>
            ) : (
              <a class="button" href={`/auth/google?to=${encodeURIComponent(to)}`}>
                {t('login.google')} <Icon name="arrow" />
              </a>
            )}
          </section>
          <div class="login-art">
            <img src={asset('layers.svg')} width="800" height="600" alt="" />
            <div>
              <strong>{t('login.tagline')}</strong>
              <p>{t('login.context')}</p>
            </div>
          </div>
        </Layout>,
      ),
    );
  });

  app.post('/login/lang', async (c) => {
    const form = await c.req.parseBody();
    rememberLanguage(c, env, form.lang);
    return c.redirect(`/login?to=${encodeURIComponent(localPath(String(form.to ?? '/')))}`);
  });

  if (env.signIn === 'google') {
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
      const who =
        valid && code ? await identify(env, keys, code, flow.nonce ?? '', fetchImpl) : null;
      return finish(c, who, flow.to ?? '/');
    });
  }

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
    const view = c.get('view');
    const { t } = view;
    return c.html(
      document(
        <Layout view={view} title={t('device.title')}>
          <h1>{t('device.title')}</h1>
          <p>{t('device.warning')}</p>
          <form class="narrow" method="post" action="/device">
            <label class="field">
              <span>{t('device.code')}</span>
              <input
                name="code"
                value={code}
                required
                autocomplete="off"
                autocapitalize="characters"
              />
            </label>
            <button type="submit">{t('device.connect')}</button>
          </form>
        </Layout>,
      ),
    );
  });
  device.post('/', async (c) => {
    const form = await c.req.parseBody();
    await confirmDevice(db, String(form.code), c.get('person').id);
    const view = c.get('view');
    return c.html(
      document(
        <Layout view={view} title={view.t('device.title')}>
          <h1>{view.t('device.done')}</h1>
        </Layout>,
      ),
    );
  });
  app.route('/device', device);
  return app;
}
