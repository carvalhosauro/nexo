import { Hono } from 'hono';
import { readLink, useLink } from '../auth/links';
import type { Deps } from '../deps';
import { signIn } from './auth';
import { Icon } from './icon';
import { document, Layout, makeView } from './layout';

/** The page a sign-in link opens. */
export function enterRoutes({ db, env }: Deps): Hono {
  const app = new Hono();
  app.use('/enter/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });
  app.get('/enter/:token', async (c) => {
    const person = await readLink(db, c.req.param('token'));
    const view = makeView(c, { timezone: env.timezone });
    const { t } = view;
    const unnamed = person.name === person.email;
    return c.html(
      document(
        <Layout view={view} title={t('login.title')}>
          <h1>{unnamed ? t('enter.welcome') : t('welcome.hello', { name: person.name })}</h1>
          <p>{t('enter.hint', { email: person.email })}</p>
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
