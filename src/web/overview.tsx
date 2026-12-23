import { Hono } from 'hono';
import { z } from 'zod';
import { coverage, featureLinks, newest } from '../decisions/coverage';
import { activityByMonth } from '../decisions/stats';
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

  web.get('/features', async (c) => {
    const [seen, activity] = await Promise.all([
      overview(),
      activityByMonth(db, new Date(), env.timezone),
    ]);
    const months = new Map(
      seen.features.map((f) => [f.id, activity.of((x) => x.featureId === f.id)]),
    );
    return c.html(document(<FeaturesPage view={c.get('view')} months={months} {...seen} />));
  });

  web.get('/features/map', async (c) => {
    const [seen, links] = await Promise.all([overview(), featureLinks(db)]);
    return c.html(document(<MapPage view={c.get('view')} links={links} {...seen} />));
  });

  web.get('/timeline', async (c) => {
    const asked = filterSchema.parse(c.req.query());
    const feature = asked.feature && (await getFeature(db, asked.feature)).id;
    const filters = { area: asked.area, feature };
    const now = new Date();
    const [context, covered, activity, { entries, next }] = await Promise.all([
      listContext(db),
      coverage(db, now, env.timezone),
      activityByMonth(db, now, env.timezone),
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
    const months = activity.of(
      (x) =>
        [x.areaId, undefined].includes(asked.area) && [x.featureId, undefined].includes(feature),
    );
    const page = { filters, context, entries, next, last, now, months };
    return c.html(document(<TimelinePage view={c.get('view')} {...page} />));
  });

  web.get('/f/:id', async (c) => {
    const asked = pathId(c.req.param('id'));
    const feature = await getFeature(db, asked);
    if (feature.id !== asked) return c.redirect(`/f/${feature.id}`);
    const now = new Date();
    const [entries, covered, activity] = await Promise.all([
      featureTimeline(db, feature.id, env.timezone),
      coverage(db, now, env.timezone),
      activityByMonth(db, now, env.timezone),
    ]);
    const seen = covered.find((f) => f.id === feature.id);
    const months = activity.of((x) => x.featureId === feature.id);
    const page = { feature, entries, seen, months, now };
    return c.html(document(<FeaturePage view={c.get('view')} {...page} />));
  });

  return web;
}
