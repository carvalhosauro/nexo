import { Hono } from 'hono';
import { coverage } from '../decisions/coverage';
import { featureTimeline } from '../decisions/timeline';
import type { Deps } from '../deps';
import { getFeature, listContext } from '../taxonomy';
import type { WebVars } from './auth';
import { FeaturePage } from './feature';
import { FeaturesPage } from './features';
import { document } from './layout';
import { pathId } from './request';

/** Pages that look at the product as a whole, or at one feature of it. */
export function overviewRoutes({ db, env }: Deps): Hono<WebVars> {
  const web = new Hono<WebVars>();

  web.get('/features', async (c) => {
    const now = new Date();
    const [features, { areas }] = await Promise.all([
      coverage(db, now, env.timezone),
      listContext(db),
    ]);
    const hasAreas = areas.length > 0;
    return c.html(document(<FeaturesPage view={c.get('view')} {...{ features, hasAreas, now }} />));
  });

  web.get('/f/:id', async (c) => {
    const asked = pathId(c.req.param('id'));
    const feature = await getFeature(db, asked);
    if (feature.id !== asked) return c.redirect(`/f/${feature.id}`);
    const entries = await featureTimeline(db, feature.id, env.timezone);
    return c.html(document(<FeaturePage view={c.get('view')} {...{ feature, entries }} />));
  });

  return web;
}
