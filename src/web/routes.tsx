import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { csrf } from 'hono/csrf';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { z } from 'zod';
import { readSession } from '../auth/sessions';
import { people } from '../db/schema';
import { featureTimeline, getDecision } from '../decisions/read';
import { searchDecisions } from '../decisions/search';
import { DomainError } from '../decisions/types';
import { type Deps, STATUS } from '../http/app';
import { translateError } from '../i18n';
import { getFeature, listContext } from '../taxonomy';
import { authRoutes, requireSession, SESSION, type WebVars } from './auth';
import { DecisionPage, HistoryPage } from './decision';
import { FeaturePage } from './feature';
import { document, Layout, makeView } from './layout';
import { SearchPage, STATUSES } from './search';

const id = z.coerce.number().int().positive().max(2_147_483_647);
const optionalId = id.optional().catch(undefined);

/** An address with anything but a number leads nowhere. */
export function pathId(value: string | undefined): number {
  const { data } = id.safeParse(value);
  if (data === undefined) throw new DomainError('not_found', 'Página não encontrada');
  return data;
}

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
    ['icon.svg', 'image/svg+xml'],
  ] as const) {
    const file = Bun.file(new URL(`./${name}`, import.meta.url));
    app.get(`/${name}`, async (c) =>
      c.body(await file.text(), 200, {
        'content-type': `${type}; charset=utf-8`,
        'cache-control': 'public, max-age=300',
      }),
    );
  }

  app.use(csrf({ origin }));
  app.route('/', authRoutes(deps));

  const web = new Hono<WebVars>();
  web.use(requireSession(deps));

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
    return c.html(document(<SearchPage view={c.get('view')} {...{ filters, context, found }} />));
  });

  web.get('/d/:n', async (c) => {
    const d = await getDecision(db, pathId(c.req.param('n')));
    return c.html(document(<DecisionPage view={c.get('view')} d={d} />));
  });
  web.get('/d/:n/history', async (c) => {
    const d = await getDecision(db, pathId(c.req.param('n')));
    return c.html(document(<HistoryPage view={c.get('view')} d={d} />));
  });

  web.get('/f/:id', async (c) => {
    const asked = pathId(c.req.param('id'));
    const feature = await getFeature(db, asked);
    if (feature.id !== asked) return c.redirect(`/f/${feature.id}`);
    const entries = await featureTimeline(db, feature.id);
    return c.html(document(<FeaturePage view={c.get('view')} {...{ feature, entries }} />));
  });

  web.post('/lang', async (c) => {
    const { lang } = await c.req.parseBody();
    await db
      .update(people)
      .set({ lang: lang === 'en' ? 'en' : 'pt-BR' })
      .where(eq(people.id, c.get('person').id));
    const back = URL.parse(c.req.header('referer') ?? '');
    return c.redirect(back?.origin === origin ? back.pathname + back.search : '/');
  });

  web.all('*', () => {
    throw new DomainError('not_found', 'Página não encontrada');
  });
  app.route('/', web);
  return app;
}
