import { Hono } from 'hono';
import { z } from 'zod';
import { coverage, featureLinks, newest } from '../decisions/coverage';
import { featureTimeline, productTimeline } from '../decisions/timeline';
import type { Deps } from '../deps';
import { getFeature, listContext } from '../taxonomy';
import type { WebVars } from './auth';
import { FeaturePage } from './feature';
import { FeaturesPage } from './features';
import { document } from './layout';
import { MapPage } from './map-page';
import { optionalId, pathId } from './request';
import { TimelinePage } from './timeline-page';

const filterSchema = z.object({
  area: optionalId,
  feature: optionalId,
  after: z.string().max(40).catch(''),
});

/** Pages that look at the product as a whole, or at one feature of it. */
export function overviewRoutes({ db, env }: Deps): Hono<WebVars> {
  const web = new Hono<WebVars>();

  async function overview() {
    const now = new Date();
    const [features, { areas }] = await Promise.all([
      coverage(db, now, env.timezone),
      listContext(db),
    ]);
    return { features, hasAreas: areas.length > 0, now };
  }

  web.get('/features', async (c) =>
    c.html(document(<FeaturesPage view={c.get('view')} {...(await overview())} />)),
  );

  web.get('/features/map', async (c) => {
    const [seen, links] = await Promise.all([overview(), featureLinks(db)]);
    return c.html(document(<MapPage view={c.get('view')} links={links} {...seen} />));
  });

  web.get('/timeline', async (c) => {
    const asked = filterSchema.parse(c.req.query());
    const feature = asked.feature && (await getFeature(db, asked.feature)).id;
    const filters = { area: asked.area, feature };
    const now = new Date();
    const [context, covered, { entries, next }] = await Promise.all([
      listContext(db),
      coverage(db, now, env.timezone),
      productTimeline(db, {
        timeZone: env.timezone,
        after: asked.after,
        ...(asked.area ? { areaId: asked.area } : {}),
        ...(feature ? { featureId: feature } : {}),
      }),
    ]);
    const last = newest(
      covered.filter(
        (f) => [f.areaId, undefined].includes(asked.area) && [f.id, undefined].includes(feature),
      ),
    );
    const page = { filters, context, entries, next, last, now };
    return c.html(document(<TimelinePage view={c.get('view')} {...page} />));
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
