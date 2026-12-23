import { Hono } from 'hono';
import { assertRole } from '../decisions/types';
import type { Deps } from '../deps';
import {
  type Context,
  createAreas,
  createFeature,
  type FeatureRef,
  getFeature,
  listContext,
  mergeFeatures,
  removeArea,
  renameArea,
  updateFeature,
} from '../taxonomy';
import type { WebVars } from './auth';
import { featureOptions, Text } from './fields';
import { chosen } from './form-values';
import { document, Layout, type View } from './layout';
import { Picker, Select } from './parts';
import { field, form, number } from './request';

/** What an area, a feature and a decision are, by example. */
export function HowItFits({ view: { t } }: { view: View }) {
  return (
    <ol class="fits">
      {(['area', 'feature', 'decision'] as const).map((level) => (
        <li>
          <strong>{t(`fits.${level}`)}</strong>
          <span>{t(`fits.${level}What`)}</span>
          <em>{t(`fits.${level}Example`)}</em>
        </li>
      ))}
    </ol>
  );
}

export const NewAreas = ({ view }: { view: View }) => (
  <form class="sheet" method="post" action="/areas">
    <Text
      view={view}
      name="names"
      label="area.names"
      hint="area.namesHint"
      value=""
      long
      required
    />
    <button type="submit">{view.t('area.create')}</button>
  </form>
);

export const NewFeature = ({ view, areaId }: { view: View; areaId: number }) => (
  <form class="sheet" method="post" action="/features">
    <input type="hidden" name="area" value={areaId} />
    <Text
      view={view}
      name="name"
      label="feature.name"
      hint="feature.nameHint"
      value=""
      max={120}
      required
    />
    <button type="submit">{view.t('feature.create')}</button>
  </form>
);

/** The name of an area, and a way to delete one created by mistake. */
export function EditArea(props: { view: View; id: number; name: string; empty: boolean }) {
  const { view, id, name, empty } = props;
  const { t } = view;
  return (
    <>
      <form class="sheet" method="post" action={`/areas/${id}`}>
        <Text view={view} name="name" label="area.name" value={name} max={120} required />
        <button type="submit">{t('form.save')}</button>
      </form>
      {empty ? (
        <form class="sheet" method="post" action={`/areas/${id}/remove`}>
          <button type="submit" class="danger" data-confirm={t('area.confirmRemove', { name })}>
            {t('area.remove')}
          </button>
        </form>
      ) : (
        <p class="soft">{t('area.keep')}</p>
      )}
    </>
  );
}

type Entry = Context['features'][number];

function EditFeature({ view, feature, context }: { view: View; feature: Entry; context: Context }) {
  const { t } = view;
  const { id, name } = feature;
  const others = { ...context, features: context.features.filter((f) => f.id !== id) };
  return (
    <Layout view={view} title={t('feature.edit', { name })}>
      <h1>{t('feature.edit', { name })}</h1>
      <form class="sheet group" method="post">
        <Text view={view} name="name" label="feature.name" value={name} max={120} required />
        <Select
          name="area"
          label={t('search.area')}
          value={String(feature.areaId)}
          options={context.areas.map((a) => ({ value: a.id, label: a.name }))}
        />
        {feature.aliases.length > 0 && (
          <p class="meta">{t('feature.aliases', { names: feature.aliases.join(', ') })}</p>
        )}
        <button type="submit">{t('form.save')}</button>
      </form>
      {others.features.length > 0 && (
        <form class="sheet group" method="post" action={`/f/${id}/merge`}>
          <h2>{t('feature.merge')}</h2>
          <p class="soft">{t('feature.mergeHint', { name })}</p>
          <Select
            name="into"
            label={t('feature.mergeInto')}
            options={featureOptions(others)}
            empty={t('form.choose')}
          />
          <button type="submit" class="danger" data-confirm={t('feature.confirmMerge', { name })}>
            {t('feature.mergeDo')}
          </button>
        </form>
      )}
      <Picker view={view} />
    </Layout>
  );
}

/** Asks before creating something that looks like what already exists. */
function SimilarFeature(props: {
  view: View;
  areaId: number;
  name: string;
  similar: FeatureRef[];
  taken: boolean;
}) {
  const { view, areaId, name, similar, taken } = props;
  const { t } = view;
  const title = t(taken ? 'feature.taken' : 'feature.similar', { name });
  return (
    <Layout view={view} title={title}>
      <h1>{title}</h1>
      <p>{t('feature.similarHint')}</p>
      <ul class="rows">
        {similar.map((f) => (
          <li class="row">
            <a class="row-title" href={`/f/${f.id}`}>
              {f.name}
            </a>
            <p class="meta">{f.area}</p>
          </li>
        ))}
      </ul>
      <form class="submit" method="post" action="/features">
        <input type="hidden" name="area" value={areaId} />
        <input type="hidden" name="name" value={name} />
        <input type="hidden" name="confirmed" value="1" />
        {!taken && <button type="submit">{t('feature.createAnyway')}</button>}
        <a class="button second" href="/features">
          {t('feature.back')}
        </a>
      </form>
    </Layout>
  );
}

/** Creating, renaming, moving and joining areas and features, from the page that lists them. */
export function organizeRoutes({ db }: Deps): Hono<WebVars> {
  const web = new Hono<WebVars>();
  const saved = (anchor = '') => `/features?done=done.saved${anchor}`;

  web.post('/areas', async (c) => {
    const names = field(await form(c), 'names').split(/[\r\n,;]+/);
    const given = names.map((name) => name.trim()).filter(Boolean);
    await createAreas(db, c.get('actor'), given);
    return c.redirect(saved());
  });
  web.post('/areas/:n', async (c) => {
    await renameArea(db, c.get('actor'), number(c), field(await form(c), 'name'));
    return c.redirect(saved(`#area-${number(c)}`));
  });
  web.post('/areas/:n/remove', async (c) => {
    await removeArea(db, c.get('actor'), number(c));
    return c.redirect(saved());
  });

  web.post('/features', async (c) => {
    const f = await form(c);
    const [areaId, name] = [chosen(field(f, 'area'), 'area'), field(f, 'name')];
    const confirmed = field(f, 'confirmed') === '1';
    const made = await createFeature(db, c.get('actor'), { areaId, name, confirmed });
    if ('created' in made) return c.redirect(saved(`#feature-${made.created.id}`));
    const same = (x: FeatureRef) => x.name.toLowerCase() === name.trim().toLowerCase();
    const taken = confirmed || (made.similar.length === 1 && made.similar.some(same));
    const props = { view: c.get('view'), areaId, name, similar: made.similar, taken };
    return c.html(document(<SimilarFeature {...props} />), 422);
  });
  web.get('/f/:n/edit', async (c) => {
    assertRole(c.get('actor'), 'manager');
    const { id } = await getFeature(db, number(c));
    const context = await listContext(db);
    const feature = context.features.find((f) => f.id === id);
    if (!feature) return c.notFound();
    return c.html(document(<EditFeature view={c.get('view')} {...{ feature, context }} />));
  });
  web.post('/f/:n/edit', async (c) => {
    const f = await form(c);
    const change = { name: field(f, 'name'), areaId: chosen(field(f, 'area'), 'area') };
    await updateFeature(db, c.get('actor'), number(c), change);
    return c.redirect(saved(`#feature-${number(c)}`));
  });
  web.post('/f/:n/merge', async (c) => {
    const into = chosen(field(await form(c), 'into'), 'feature');
    await mergeFeatures(db, c.get('actor'), number(c), into);
    return c.redirect(saved(`#feature-${into}`));
  });
  return web;
}
