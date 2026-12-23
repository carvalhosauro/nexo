import { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { Db } from '../db/client';
import { type DecisionView, getDecision } from '../decisions/read';
import type { Saved } from '../decisions/records';
import { supersede } from '../decisions/retire';
import { searchDecisions } from '../decisions/search';
import { assertRole, DomainError } from '../decisions/types';
import { createDecision, reviseDecision } from '../decisions/write';
import type { Deps } from '../deps';
import { STATUS } from '../http/status';
import { translateError } from '../i18n';
import { createFeature, type FeatureRef, listContext } from '../taxonomy';
import { abilities } from './abilities';
import type { WebVars } from './auth';
import { DecisionForm } from './form';
import {
  chosen,
  emptyForm,
  type FormValues,
  fromDecision,
  readForm,
  toDraft,
  toReplace,
} from './form-values';
import { document } from './layout';
import { type C, done, field, form, number } from './request';

type Sheet = Omit<Parameters<typeof DecisionForm>[0], 'view' | 'context'>;

class SimilarFeatures extends Error {
  constructor(readonly found: FeatureRef[]) {
    super('similar features');
  }
}

/** Recording, editing and replacing a decision. */
export function formRoutes({ db }: Deps): Hono<WebVars> {
  const web = new Hono<WebVars>();
  const sheet = async (c: C, props: Sheet, status: ContentfulStatusCode = 200) =>
    c.html(
      document(<DecisionForm view={c.get('view')} context={await listContext(db)} {...props} />),
      status,
    );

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
    assertRole(c.get('actor'), 'member');
    const values = emptyForm({
      title: c.req.query('title') ?? '',
      feature: c.req.query('feature') ?? '',
    });
    return sheet(c, { title: 'form.new', action: '/new', values });
  });
  web.post('/new', async (c) => {
    assertRole(c.get('actor'), 'member');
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
    assertRole(c.get('actor'), 'member');
    const { d, props } = await replacing(number(c));
    return sheet(c, { ...props, values: toReplace(d) });
  });
  web.post('/d/:n/supersede', async (c) => {
    const n = number(c);
    const { props } = await replacing(n);
    return save(c, props, (tx, v, id) => supersede(tx, c.get('actor'), n, toDraft(v, id)));
  });
  return web;
}
