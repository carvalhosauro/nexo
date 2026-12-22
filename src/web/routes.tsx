import { eq } from 'drizzle-orm';
import { Hono, type Context as Http } from 'hono';
import { getCookie } from 'hono/cookie';
import { csrf } from 'hono/csrf';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { z } from 'zod';
import { readSession } from '../auth/sessions';
import { confirmLink, readLink } from '../chat/link';
import type { Db } from '../db/client';
import { people } from '../db/schema';
import { linkDecisions, unlinkDecisions } from '../decisions/links';
import {
  type DecisionSummary,
  type DecisionView,
  featureTimeline,
  getDecision,
  myQueue,
  type RevisionView,
  summaries,
} from '../decisions/read';
import { acknowledge, approve, contest } from '../decisions/respond';
import { proposeRevocation, resolveRetirement, supersede } from '../decisions/retire';
import { searchDecisions } from '../decisions/search';
import { DomainError } from '../decisions/types';
import {
  completeRationale,
  createDecision,
  type MetadataPatch,
  reviseDecision,
  type Saved,
  setApprovers,
  updateMetadata,
} from '../decisions/write';
import { type Deps, STATUS } from '../http/app';
import { type Key, translateError } from '../i18n';
import { createFeature, type FeatureRef, getFeature, listContext } from '../taxonomy';
import { abilities, Tools, YourTurn, YourWork } from './actions';
import { adminRoutes, RedactForm } from './admin';
import {
  authRoutes,
  localPath,
  rememberLanguage,
  requireSession,
  SESSION,
  type WebVars,
} from './auth';
import { DecisionPage, HistoryPage } from './decision';
import { FeaturePage } from './feature';
import {
  chosen,
  DecisionForm,
  emptyForm,
  type FormValues,
  fromDecision,
  readForm,
  readLinks,
  toDraft,
  toReplace,
} from './form';
import { document, Layout, makeView, STATUSES } from './layout';
import { QueuePage } from './queue';
import { SearchPage } from './search';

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
    ['pickers.js', 'text/javascript'],
    ['icon.svg', 'image/svg+xml'],
    ['layers.svg', 'image/svg+xml'],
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

  type C = Http<WebVars>;
  const form = (c: C) => c.req.formData().catch(() => new FormData());
  const number = (c: C) => pathId(c.req.param('n'));
  const field = (f: FormData, name: string) => String(f.get(name) ?? '');
  const done = (c: C, n: number, key: Key) => c.redirect(`/d/${n}?done=${key}`);

  async function decisionPage(c: C, n: number, error?: DomainError) {
    const [d, context] = await Promise.all([getDecision(db, n), listContext(db)]);
    const old = d.replaces?.status === 'pending' ? await getDecision(db, d.replaces.number) : null;
    const view = c.get('view');
    const can = abilities(d, c.get('person'), old);
    const message = error && translateError(view.lang, error.message);
    const props = { view, d, old, can, context };
    return c.html(
      document(
        <DecisionPage
          view={view}
          d={d}
          {...(message ? { error: message } : {})}
          turn={<YourTurn {...props} />}
          work={<YourWork {...props} />}
          tools={<Tools {...props} />}
        />,
      ),
      error ? STATUS[error.code] : 200,
    );
  }

  /** Runs an answer about a decision. A refusal shows the decision as it is now. */
  async function act(c: C, n: number, key: Key, run: () => Promise<unknown>) {
    try {
      await run();
    } catch (error) {
      const shown = error instanceof DomainError && ['stale', 'invalid'].includes(error.code);
      if (!shown) throw error;
      return decisionPage(c, n, error);
    }
    return done(c, n, key);
  }

  web.get('/queue', async (c) => {
    const queue = await myQueue(db, c.get('person').id);
    return c.html(document(<QueuePage view={c.get('view')} queue={queue} />));
  });

  type Sheet = Omit<Parameters<typeof DecisionForm>[0], 'view' | 'context'>;
  const sheet = async (c: C, props: Sheet, status: ContentfulStatusCode = 200) =>
    c.html(
      document(<DecisionForm view={c.get('view')} context={await listContext(db)} {...props} />),
      status,
    );

  class SimilarFeatures extends Error {
    constructor(readonly found: FeatureRef[]) {
      super('similar features');
    }
  }

  /** The chosen feature, or the new one typed in the form. */
  async function featureOf(tx: Db, c: C, v: FormValues, confirmed: string): Promise<number> {
    if (!v.newFeature) return chosen(v.feature, 'feature');
    const made = await createFeature(tx, c.get('actor'), {
      areaId: chosen(v.newArea, 'area'),
      name: v.newFeature,
      confirmed: confirmed === v.newFeature,
    });
    if ('similar' in made) throw new SimilarFeatures(made.similar);
    return made.created.id;
  }

  /** Saves a form, or gives it back as typed with what went wrong. */
  async function save(
    c: C,
    props: Pick<Sheet, 'title' | 'action' | 'beside'>,
    run: (tx: Db, v: FormValues, featureId: number) => Promise<Saved>,
    onStale?: () => Promise<DecisionView>,
  ) {
    const sent = await form(c);
    const values = readForm(sent);
    try {
      const saved = await db.transaction(async (tx) =>
        run(tx, values, await featureOf(tx, c, values, field(sent, 'feature_confirmed'))),
      );
      return done(c, saved.number, 'done.recorded');
    } catch (error) {
      if (error instanceof SimilarFeatures) {
        return sheet(c, { ...props, values, similarFeatures: error.found }, 422);
      }
      if (!(error instanceof DomainError) || error.code === 'forbidden') throw error;
      const message = translateError(c.get('view').lang, error.message);
      if (error.code === 'stale' && onStale) {
        const d = await onStale();
        const next = { ...values, base: String(d.current.id) };
        const beside = { d, heading: 'form.current' as const };
        return sheet(c, { ...props, values: next, beside, error: message }, 409);
      }
      return sheet(c, { ...props, values, error: message }, STATUS[error.code]);
    }
  }

  web.get('/new', async (c) => {
    const values = emptyForm({
      title: c.req.query('title') ?? '',
      feature: c.req.query('feature') ?? '',
    });
    return sheet(c, { title: 'form.new', action: '/new', values });
  });
  web.post('/new', async (c) => {
    const props = { title: 'form.new', action: '/new' } as const;
    const sent = await form(c);
    const values = readForm(sent);
    const featureId = Number(values.feature);
    if (!field(sent, 'checked') && !values.newFeature && Number.isInteger(featureId) && featureId) {
      // Words only: the model finds everything in a small feature somewhat similar.
      const similar = await searchDecisions(db, null, {
        q: values.title,
        featureId,
        status: ['in_force', 'awaiting', 'open'],
        limit: 5,
      });
      if (values.title.trim() && similar.length) return sheet(c, { ...props, values, similar });
    }
    return save(c, props, (tx, v, id) => createDecision(tx, c.get('actor'), toDraft(v, id)));
  });

  web.get('/d/:n/edit', async (c) => {
    const d = await getDecision(db, number(c));
    if (!abilities(d, c.get('person'), null).edit) {
      throw new DomainError('forbidden', 'Só quem registrou, aprovadores e administradores editam');
    }
    const action = `/d/${d.number}/edit`;
    return sheet(c, { title: 'form.edit', action, values: fromDecision(d) });
  });
  web.post('/d/:n/edit', async (c) => {
    const n = number(c);
    return save(
      c,
      { title: 'form.edit', action: `/d/${n}/edit` },
      (tx, v, id) => reviseDecision(tx, c.get('actor'), n, toDraft(v, id), Number(v.base)),
      () => getDecision(db, n),
    );
  });

  const replacing = async (n: number) => {
    const d = await getDecision(db, n);
    return {
      d,
      props: {
        title: 'form.supersede',
        action: `/d/${n}/supersede`,
        beside: { d, heading: 'form.replacing' },
      } as const,
    };
  };
  web.get('/d/:n/supersede', async (c) => {
    const { d, props } = await replacing(number(c));
    return sheet(c, { ...props, values: toReplace(d) });
  });
  web.post('/d/:n/supersede', async (c) => {
    const n = number(c);
    const { props } = await replacing(n);
    return save(c, props, (tx, v, id) => supersede(tx, c.get('actor'), n, toDraft(v, id)));
  });

  web.get('/d/:n', (c) => decisionPage(c, number(c)));
  // Only fetch the small navigation labels when the switcher is used. The browser
  // passes IDs in the exact order of the originating search, timeline or queue.
  web.get('/d/:n/siblings', async (c) => {
    const n = number(c);
    const ids = c.req.query('ids')?.split(',');
    const { t } = c.get('view');
    if (ids && ids.length > 100) return c.body(null, 400);
    const rows: DecisionSummary[] = ids
      ? await summaries(db, ids.map(pathId))
      : await searchDecisions(db, null, {});
    if (!ids && !rows.some((row) => row.number === n)) {
      rows.unshift(...(await summaries(db, [n])));
    }
    c.header('Cache-Control', 'private, no-store');
    return c.json(
      rows.map((row) => ({
        id: row.number,
        title: row.title || t('decision.redacted'),
        sub: `D-${row.number} · ${row.area} › ${row.feature} · ${t(`status.${row.status}`)}`,
      })),
    );
  });
  web.get('/d/:n/history', async (c) => {
    const d = await getDecision(db, number(c));
    const view = c.get('view');
    const tools = (r: RevisionView) => (
      <RedactForm view={view} number={d.number} revisionId={r.id} hidden={r.redactedFields} />
    );
    const admin = c.get('person').role === 'admin';
    return c.html(document(<HistoryPage view={view} d={d} {...(admin ? { tools } : {})} />));
  });

  web.post('/d/:n/approve', async (c) => {
    const [n, f] = [number(c), await form(c)];
    return act(c, n, 'done.approved', async () =>
      approve(db, c.get('actor'), n, chosen(field(f, 'revision'), 'revision')),
    );
  });
  web.post('/d/:n/contest', async (c) => {
    const [n, f] = [number(c), await form(c)];
    return act(c, n, 'done.contested', async () =>
      contest(db, c.get('actor'), n, chosen(field(f, 'revision'), 'revision'), field(f, 'reason')),
    );
  });
  web.post('/d/:n/ack', async (c) => {
    const [n, f] = [number(c), await form(c)];
    return act(c, n, 'done.acknowledged', async () =>
      acknowledge(db, c.get('actor'), n, chosen(field(f, 'revision'), 'revision')),
    );
  });
  web.post('/d/:n/rationale', async (c) => {
    const [n, f] = [number(c), await form(c)];
    return act(c, n, 'done.rationale', async () =>
      completeRationale(
        db,
        c.get('actor'),
        n,
        field(f, 'rationale'),
        chosen(field(f, 'base'), 'base'),
      ),
    );
  });
  web.post('/d/:n/revoke', async (c) => {
    const [n, f] = [number(c), await form(c)];
    return act(c, n, 'done.asked', () =>
      proposeRevocation(db, c.get('actor'), n, field(f, 'reason')),
    );
  });
  web.post('/d/:n/approvers', async (c) => {
    const [n, f] = [number(c), await form(c)];
    return act(c, n, 'done.saved', () =>
      setApprovers(db, c.get('actor'), n, f.getAll('approver').map(Number)),
    );
  });
  web.post('/d/:n/metadata', async (c) => {
    const [n, f] = [number(c), await form(c)];
    return act(c, n, 'done.saved', async () =>
      updateMetadata(db, c.get('actor'), n, {
        featureId: chosen(field(f, 'feature'), 'feature'),
        squad: field(f, 'squad'),
        participantIds: f.getAll('participant').map(Number),
        links: readLinks(f) as MetadataPatch['links'],
      }),
    );
  });
  web.post('/d/:n/links', async (c) => {
    const [n, f] = [number(c), await form(c)];
    return act(c, n, 'done.saved', async () => {
      const to = chosen(field(f, 'to').replace(/^\s*D-/i, ''), 'number');
      const { data: kind } = z.enum(['depends_on', 'conflicts_with']).safeParse(f.get('kind'));
      if (!kind) throw new DomainError('invalid', 'kind: unknown');
      return (f.has('remove') ? unlinkDecisions : linkDecisions)(db, c.get('actor'), n, to, kind);
    });
  });
  web.post('/retirements/:id', async (c) => {
    const f = await form(c);
    const revision = Number(field(f, 'revision'));
    const { data: verdict } = z.enum(['approve', 'reject']).safeParse(f.get('verdict'));
    return act(c, pathId(field(f, 'back')), 'done.answered', async () => {
      if (!verdict) throw new DomainError('invalid', 'verdict: unknown');
      return resolveRetirement(db, c.get('actor'), pathId(c.req.param('id')), verdict, {
        reason: field(f, 'reason'),
        ...(revision ? { seenRevisionId: revision } : {}),
      });
    });
  });

  web.get('/f/:id', async (c) => {
    const asked = pathId(c.req.param('id'));
    const feature = await getFeature(db, asked);
    if (feature.id !== asked) return c.redirect(`/f/${feature.id}`);
    const entries = await featureTimeline(db, feature.id);
    return c.html(document(<FeaturePage view={c.get('view')} {...{ feature, entries }} />));
  });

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
