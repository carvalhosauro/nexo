import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { deviceLink, readLink, useLink } from '../auth/links';
import { readSession } from '../auth/sessions';
import type { Deps } from '../deps';
import { SESSION, signIn, type WebVars } from './auth';
import { Icon } from './icon';
import { document, Layout, makeView, type View } from './layout';
import { Copy } from './parts';

/** The page a sign-in link opens. */
export function enterRoutes({ db, env }: Deps): Hono {
  const app = new Hono();
  app.use('/enter/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });
  app.get('/enter/:token', async (c) => {
    // People open the same message again to come back. The link is spent, but they are already in.
    const session = await readSession(db, getCookie(c, SESSION) ?? '');
    const person = await readLink(db, c.req.param('token')).catch((error) => {
      if (session) return null;
      throw error;
    });
    if (!person) return c.redirect('/');
    const view = makeView(c, { timezone: env.timezone });
    const { t } = view;
    const unnamed = person.name === person.email;
    return c.html(
      document(
        <Layout view={view} title={t('login.title')}>
          <h1>{unnamed ? t('enter.welcome') : t('welcome.hello', { name: person.name })}</h1>
          <p>{t('welcome.what')}</p>
          <p class="soft">{t('enter.hint', { email: person.email })}</p>
          <form class="narrow" method="post">
            {unnamed && (
              <label class="field">
                <span>{t('enter.name')}</span>
                <input name="name" required maxlength={200} autocomplete="name" />
              </label>
            )}
            <button type="submit">
              {t('login.title')} <Icon name="arrow" />
            </button>
          </form>
        </Layout>,
      ),
    );
  });
  app.post('/enter/:token', async (c) => {
    const form = await c.req.parseBody();
    const person = await useLink(db, c.req.param('token'), String(form.name ?? ''));
    return signIn(c, { db, env }, person, '/');
  });
  return app;
}

const DevicePage = ({ view, url }: { view: View; url?: string }) => (
  <Layout view={view} title={view.t('myLink.title')}>
    <h1>{view.t('myLink.title')}</h1>
    <p>{view.t(url ? 'myLink.open' : 'myLink.what')}</p>
    {url ? (
      <Copy view={view} text={url} />
    ) : (
      <form method="post">
        <button type="submit">
          <Icon name="link" /> {view.t('myLink.get')}
        </button>
      </form>
    )}
  </Layout>
);

/** How someone who is in brings in their phone, without asking an administrator. */
export function deviceRoutes({ db, env }: Deps): Hono<WebVars> {
  const web = new Hono<WebVars>();
  web.get('/my-link', (c) => c.html(document(<DevicePage view={c.get('view')} />)));
  web.post('/my-link', async (c) => {
    const url = await deviceLink(db, env, c.get('actor'));
    c.header('Cache-Control', 'no-store');
    return c.html(document(<DevicePage view={c.get('view')} url={url} />));
  });
  return web;
}
