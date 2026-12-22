import { strToU8, zipSync } from 'fflate';
import { Hono, type Context as Http } from 'hono';
import type { Db } from '../db/client';
import { REDACTABLE, redactRevision } from '../decisions/redact';
import type { Actor } from '../decisions/types';
import type { Deps } from '../deps';
import { exportAll } from '../export';
import type { Key } from '../i18n';
import {
  assertAdmin,
  invitePeople,
  listPeople,
  type Person,
  setPersonActive,
  setPersonRole,
} from '../people';
import {
  createAreas,
  createFeature,
  listContext,
  mergeFeatures,
  parseCsv,
  renameFeature,
} from '../taxonomy';
import type { WebVars } from './auth';
import { featureOptions, Text } from './fields';
import { chosen } from './form-values';
import { document, Layout, type View } from './layout';
import { Flash, Select } from './parts';

function Frame({ view, title, children }: { view: View; title: Key; children?: unknown }) {
  const { t } = view;
  const tabs: [string, Key][] = [
    ['/admin/people', 'admin.people'],
    ['/admin/areas', 'admin.areas'],
    ['/admin/features', 'admin.features'],
  ];
  return (
    <Layout view={view} title={t(title)}>
      <nav class="tabs" aria-label={t('nav.admin')}>
        {tabs.map(([href, key]) => (
          <a href={href} aria-current={view.path === href ? 'page' : undefined}>
            {t(key)}
          </a>
        ))}
        <a href="/admin/export" download>
          {t('admin.export')}
        </a>
      </nav>
      <h1>{t(title)}</h1>
      <Flash view={view} />
      {children}
    </Layout>
  );
}

/** What an administrator sees under each version, to hide text that should not be there. */
export function RedactForm(props: {
  view: View;
  number: number;
  revisionId: number;
  hidden: string[];
}) {
  const { view, number, revisionId, hidden } = props;
  const { t } = view;
  return (
    <details>
      <summary>{t('admin.redact')}</summary>
      <form class="sheet" method="post" action="/admin/redact">
        <input type="hidden" name="revision" value={revisionId} />
        <input type="hidden" name="back" value={number} />
        <p>{t('admin.redactHint')}</p>
        <div class="boxes">
          {REDACTABLE.filter((f) => !hidden.includes(f)).map((f) => (
            <label class="box">
              <input type="checkbox" name="field" value={f} />
              <span>{t(`form.${f}`)}</span>
            </label>
          ))}
          <label class="box">
            <input type="checkbox" name="field" value="reasons" />
            <span>{t('form.reasons')}</span>
          </label>
        </div>
        <label class="box">
          <input type="checkbox" name="everywhere" value="1" checked />
          <span>{t('admin.everywhere')}</span>
        </label>
        <Text view={view} name="reason" label="action.reason" value="" required max={2000} />
        <button type="submit" class="danger" data-confirm={t('admin.confirmRedact')}>
          {t('admin.redact')}
        </button>
      </form>
    </details>
  );
}

const PersonMeta = ({ view: { t }, p }: { view: View; p: Person }) => (
  <p class="meta">
    <span>{p.email}</span>
    {p.role === 'admin' && <span>{t('admin.isAdmin')}</span>}
    {!p.active && <span>{t('admin.inactive')}</span>}
  </p>
);

function PersonRow({ view, p }: { view: View; p: Person }) {
  const { t } = view;
  const admin = p.role === 'admin';
  const name = p.name || p.email;
  return (
    <li class={`row person${p.active ? '' : ' off'}`}>
      <div>
        <strong>{p.name}</strong>
        <PersonMeta view={view} p={p} />
      </div>
      <form method="post">
        <input type="hidden" name="person" value={p.id} />
        <button
          type="submit"
          class="second"
          name="role"
          data-confirm={admin ? t('admin.confirmDemote', { name }) : undefined}
          value={admin ? 'member' : 'admin'}
        >
          {t(admin ? 'admin.makeMember' : 'admin.makeAdmin')}
        </button>
        <button
          type="submit"
          class="second"
          name="active"
          value={p.active ? '0' : '1'}
          data-confirm={p.active ? t('admin.confirmDeactivate', { name }) : undefined}
        >
          {t(p.active ? 'admin.deactivate' : 'admin.activate')}
        </button>
      </form>
    </li>
  );
}

/** People in a pasted or uploaded list. Either column order works: the address has an @. */
function readInvites(csv: string): { email: string; name: string }[] {
  const isEmail = (cell: string) => cell.includes('@');
  // The first line may be a heading.
  const rows = parseCsv(csv).filter((row, i) => i > 0 || row.some(isEmail));
  return rows.map((row) => {
    const email = row.find(isEmail) ?? '';
    return { email, name: row.find((cell) => cell !== email && cell) ?? email };
  });
}

/** A role or a sign-in permission changed in the list. */
async function changePerson(db: Db, actor: Actor, form: FormData): Promise<void> {
  const id = chosen(String(form.get('person')), 'person');
  const role = form.get('role');
  if (role !== null) await setPersonRole(db, actor, id, role === 'admin' ? 'admin' : 'member');
  if (form.has('active')) await setPersonActive(db, actor, id, form.get('active') === '1');
}

export function adminRoutes({ db }: Deps): Hono<WebVars> {
  const app = new Hono<WebVars>();
  app.use(async (c, next) => {
    assertAdmin(c.get('actor'));
    return next();
  });
  const back = (c: Http, page: string, done: Key) => c.redirect(`/admin/${page}?done=${done}`);

  app.get('/people', async (c) => {
    const view = c.get('view');
    const { t } = view;
    const everyone = await listPeople(db);
    return c.html(
      document(
        <Frame view={view} title="admin.people">
          <form class="sheet" method="post" enctype="multipart/form-data">
            <Text
              view={view}
              name="csv"
              label="admin.invite"
              hint="admin.inviteHint"
              value=""
              long
              max={200_000}
            />
            <label class="field">
              <span>{t('admin.file')}</span>
              <input type="file" name="file" accept=".csv,text/csv,text/plain" />
            </label>
            <button type="submit">{t('admin.add')}</button>
          </form>
          <ul class="rows">
            {everyone.map((p) => (
              <PersonRow view={view} p={p} />
            ))}
          </ul>
        </Frame>,
      ),
    );
  });
  app.post('/people', async (c) => {
    const form = await c.req.formData();
    const actor = c.get('actor');
    if (form.has('person')) {
      await changePerson(db, actor, form);
      return back(c, 'people', 'done.saved');
    }
    const file = form.get('file');
    const pasted = String(form.get('csv') ?? '');
    const csv = file instanceof File && file.size > 0 ? await file.text() : pasted;
    await invitePeople(db, actor, readInvites(csv));
    return back(c, 'people', 'done.saved');
  });

  app.get('/areas', async (c) => {
    const view = c.get('view');
    const { areas, features } = await listContext(db);
    return c.html(
      document(
        <Frame view={view} title="admin.areas">
          <form class="sheet" method="post">
            <Text
              view={view}
              name="names"
              label="admin.newAreas"
              hint="admin.newAreasHint"
              value=""
              long
              required
            />
            <button type="submit">{view.t('admin.add')}</button>
          </form>
          <ul class="rows">
            {areas.map((a) => (
              <li class="row">
                <a href={`/?area=${a.id}`}>{a.name}</a>
                <p class="meta">
                  {features
                    .filter((f) => f.areaId === a.id)
                    .map((f) => f.name)
                    .join(', ')}
                </p>
              </li>
            ))}
          </ul>
        </Frame>,
      ),
    );
  });
  app.post('/areas', async (c) => {
    const form = await c.req.formData();
    const names = parseCsv(String(form.get('names') ?? '')).map((row) => row[0] ?? '');
    await createAreas(db, c.get('actor'), names.filter(Boolean));
    return back(c, 'areas', 'done.saved');
  });

  app.get('/features', async (c) => {
    const view = c.get('view');
    const { t } = view;
    const context = await listContext(db);
    const options = featureOptions(context);
    return c.html(
      document(
        <Frame view={view} title="admin.features">
          <form class="sheet" method="post">
            <h2>{t('admin.newFeature')}</h2>
            <input type="hidden" name="action" value="create" />
            <div class="repeat">
              <Select
                name="area"
                label={t('search.area')}
                options={context.areas.map((a) => ({ value: a.id, label: a.name }))}
              />
              <label class="field grow">
                <span>{t('form.featureName')}</span>
                <input name="name" required maxlength={120} />
              </label>
            </div>
            <button type="submit">{t('admin.add')}</button>
          </form>
          <form class="sheet" method="post">
            <h2>{t('admin.merge')}</h2>
            <p>{t('admin.mergeHint')}</p>
            <input type="hidden" name="action" value="merge" />
            <div class="repeat">
              <Select name="feature" label={t('admin.mergeFrom')} options={options} empty="" />
              <Select name="into" label={t('admin.mergeInto')} options={options} empty="" />
            </div>
            <button type="submit" class="danger" data-confirm={t('admin.confirmMerge')}>
              {t('admin.merge')}
            </button>
          </form>
          <h2>{t('admin.rename')}</h2>
          <ul class="rows">
            {context.features.map((f) => (
              <li class="row">
                <form class="repeat" method="post">
                  <input type="hidden" name="action" value="rename" />
                  <input type="hidden" name="feature" value={f.id} />
                  <label class="field grow">
                    <span>{f.area}</span>
                    <input name="name" value={f.name} required maxlength={120} />
                  </label>
                  <button type="submit" class="second">
                    {t('admin.rename')}
                  </button>
                </form>
                {f.aliases.length > 0 && (
                  <p class="meta">{t('admin.aliases', { names: f.aliases.join(', ') })}</p>
                )}
              </li>
            ))}
          </ul>
        </Frame>,
      ),
    );
  });
  app.post('/features', async (c) => {
    const form = await c.req.formData();
    const actor = c.get('actor');
    const field = (name: string) => String(form.get(name) ?? '');
    if (field('action') === 'merge') {
      await mergeFeatures(
        db,
        actor,
        chosen(field('feature'), 'feature'),
        chosen(field('into'), 'feature'),
      );
    } else if (field('action') === 'rename') {
      await renameFeature(db, actor, chosen(field('feature'), 'feature'), field('name'));
    } else {
      const areaId = chosen(field('area'), 'area');
      await createFeature(db, actor, { areaId, name: field('name'), confirmed: true });
    }
    return back(c, 'features', 'done.saved');
  });

  app.get('/export', async (c) => {
    const { json, markdown } = await exportAll(db, c.get('view').lang);
    const files = Object.fromEntries(markdown.map((f) => [f.path, strToU8(f.body)]));
    files['decisions.json'] = strToU8(JSON.stringify(json, null, 2));
    const name = `decisions-${json.exportedAt.slice(0, 10)}.zip`;
    return c.body(new Uint8Array(zipSync(files)), 200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'no-store',
    });
  });

  app.post('/redact', async (c) => {
    const form = await c.req.formData();
    const fields = REDACTABLE.filter((f) => form.getAll('field').includes(f));
    const revision = chosen(String(form.get('revision')), 'revision');
    const number = chosen(String(form.get('back')), 'back');
    const target = {
      revisionId: revision,
      fields,
      everywhere: form.get('everywhere') === '1',
      reasons: form.getAll('field').includes('reasons'),
    };
    await redactRevision(db, c.get('actor'), target, String(form.get('reason') ?? ''));
    return c.redirect(`/d/${number}/history?done=done.redacted`);
  });
  return app;
}
