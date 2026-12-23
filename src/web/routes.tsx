import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { csrf } from 'hono/csrf';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { z } from 'zod';
import { readSession } from '../auth/sessions';
import { confirmLink, readLink } from '../chat/link';
import { people } from '../db/schema';

import { myQueue } from '../decisions/lists';
import { searchDecisions } from '../decisions/search';
import { activityByMonth, cardDetails, statusCounts } from '../decisions/stats';
import { DomainError } from '../decisions/types';
import type { Deps } from '../deps';
import { STATUS } from '../http/status';
import { translateError } from '../i18n';
import { firstSteps, type Person } from '../people';
import { listContext } from '../taxonomy';
import { adminRoutes } from './admin';
import {
  authRoutes,
  localPath,
  rememberLanguage,
  requireSession,
  SESSION,
  type WebVars,
} from './auth';
import { decisionRoutes } from './decision-routes';
import { deviceRoutes, enterRoutes } from './enter';
import { formRoutes } from './form-routes';
import { document, isCurrent, Layout, makeView, STATUSES, type View } from './layout';
import { organizeRoutes } from './organize';
import { overviewRoutes } from './overview';
import { QueuePage } from './queue';
import { field, form, optionalId } from './request';
import { SearchPage } from './search';
import { Starter, welcomeRoutes } from './welcome';

const filterSchema = z.object({
  q: z.string().max(500).catch(''),
  area: optionalId,
  feature: optionalId,
  person: optionalId,
  status: z.enum(STATUSES).optional().catch(undefined),
});

export function webRoutes(deps: Deps): Hono {
  const { db, env, embedder } = deps;
  const origin = new URL(env.publicUrl).origin;
  const app = new Hono();

  app.onError(async (error, c) => {
    const session = await readSession(db, getCookie(c, SESSION) ?? '').catch(() => null);
    const view = makeView(c, { person: session?.person ?? null, timezone: env.timezone });
    const { t } = view;
    let status: ContentfulStatusCode = 500;
    let message = t('error.500');
    if (error instanceof DomainError) {
      status = STATUS[error.code];
      message = translateError(view.lang, error.message);
    } else if (error instanceof HTTPException) {
      status = error.status;
      message = t('error.refused');
    } else console.error(c.req.method, c.req.path, error);
    const title = t(status === 404 ? 'error.404' : status === 403 ? 'error.403' : 'error.other');
    return c.html(
      document(
        <Layout view={view} title={title}>
          <h1>{title}</h1>
          <p>{message}</p>
          <p>
            <a href="/">{t('error.home')}</a>
          </p>
        </Layout>,
      ),
      status,
    );
  });

  for (const [name, type] of [
    ['styles.css', 'text/css'],
    ['app.js', 'text/javascript'],
    ['travel.js', 'text/javascript'],
    ['panels.js', 'text/javascript'],
    ['pickers.js', 'text/javascript'],
    ['board.js', 'text/javascript'],
    ['icon.svg', 'image/svg+xml'],
    ['layers.svg', 'image/svg+xml'],
  ] as const) {
    const file = Bun.file(new URL(`./${name}`, import.meta.url));
    app.get(`/${name}`, async (c) =>
      c.body(await file.text(), 200, {
        'content-type': `${type}; charset=utf-8`,
        'cache-control': isCurrent(name, c.req.query('v'))
          ? 'public, max-age=31536000, immutable'
          : 'public, max-age=300',
      }),
    );
  }

  app.use(csrf({ origin }));
  app.route('/', authRoutes(deps));
  if (env.signIn === 'link') app.route('/', enterRoutes(deps));

  const web = new Hono<WebVars>();
  web.use(requireSession(deps));

  /** What the home page draws about the product as a whole. */
  async function productNumbers() {
    const [counts, activity] = await Promise.all([
      statusCounts(db),
      activityByMonth(db, new Date(), env.timezone),
    ]);
    return { counts, months: activity.of() };
  }

  const starterFor = async (view: View, me: Person) =>
    !me.welcomedAt && <Starter view={view} env={env} steps={await firstSteps(db, me)} />;

  web.get('/', async (c) => {
    const filters = filterSchema.parse(c.req.query());
    const { q, area, feature, status, person } = filters;
    const [context, found] = await Promise.all([
      listContext(db),
      searchDecisions(db, embedder, {
        q,
        ...(area ? { areaId: area } : {}),
        ...(feature ? { featureId: feature } : {}),
        ...(person ? { personId: person } : {}),
        ...(status ? { status: [status] } : {}),
      }),
    ]);
    const asked = Object.values(filters).some(Boolean);
    const numbers = !asked && found.length > 0 ? await productNumbers() : null;
    const listed = found.map((d) => d.number);
    const cards = await cardDetails(db, listed, env.timezone);
    const view = c.get('view');
    const starter = await starterFor(view, c.get('person'));
    return c.html(
      document(<SearchPage {...{ view, filters, context, found, cards, numbers, starter }} />),
    );
  });

  web.get('/queue', async (c) => {
    const queue = await myQueue(db, c.get('person').id);
    const listed = [
      ...queue.approve,
      ...queue.acknowledge,
      ...queue.rationale,
      ...queue.retire.map((r) => r.successor ?? r.decision),
    ].map((d) => d.number);
    const cards = await cardDetails(db, listed, env.timezone);
    const props = { view: c.get('view'), queue, cards, now: new Date() };
    return c.html(document(<QueuePage {...props} />));
  });

  web.route('/', formRoutes(deps));
  web.route('/', decisionRoutes(deps));
  web.route('/', overviewRoutes(deps));
  web.route('/', organizeRoutes(deps));
  web.route('/', welcomeRoutes(deps));
  if (env.signIn === 'link') web.route('/', deviceRoutes(deps));

  web.post('/lang', async (c) => {
    const form = await c.req.parseBody();
    const lang = rememberLanguage(c, env, form.lang);
    await db
      .update(people)
      .set({ lang })
      .where(eq(people.id, c.get('person').id));
    const back = URL.parse(c.req.header('referer') ?? '');
    return c.redirect(back?.origin === origin ? localPath(back.pathname + back.search) : '/');
  });

  web.get('/chat/link', async (c) => {
    const token = c.req.query('token') ?? '';
    const { email } = await readLink(db, token);
    const view = c.get('view');
    const { t } = view;
    return c.html(
      document(
        <Layout view={view} title={t('chat.confirmTitle')}>
          <h1>{t('chat.confirmTitle')}</h1>
          <p>{t('chat.confirm', { email: email ?? '' })}</p>
          <form method="post" action="/chat/link">
            <input type="hidden" name="token" value={token} />
            <button type="submit">{t('device.connect')}</button>
          </form>
        </Layout>,
      ),
    );
  });
  web.post('/chat/link', async (c) => {
    await confirmLink(db, field(await form(c), 'token'), c.get('person'));
    return c.redirect('/queue?done=done.chat');
  });

  web.route('/admin', adminRoutes(deps));

  web.all('*', () => {
    throw new DomainError('not_found', 'Página não encontrada');
  });
  app.route('/', web);
  return app;
}
