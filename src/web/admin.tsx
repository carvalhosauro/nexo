import { strToU8, zipSync } from 'fflate';
import { Hono, type Context as Http } from 'hono';
import { createLink } from '../auth/links';
import type { Db } from '../db/client';
import { REDACTABLE, redactRevision } from '../decisions/redact';
import { type Actor, assertRole, ROLES, type Role } from '../decisions/types';
import type { Deps } from '../deps';
import { exportAll } from '../export';
import type { Key } from '../i18n';
import { invitePeople, listPeople, neverSignedIn, setPersonActive, setPersonRole } from '../people';
import type { WebVars } from './auth';
import { Text } from './fields';
import { chosen } from './form-values';
import { readInvites } from './invites';
import { document, Layout, may, type View } from './layout';
import { Flash } from './parts';
import { type Entry, PeopleList } from './people';

function Frame({ view, title, children }: { view: View; title: Key; children?: unknown }) {
  const { t } = view;
  const tabs: [string, Key][] = [['/admin/people', 'admin.people']];
  return (
    <Layout view={view} title={t(title)}>
      <nav class="tabs" aria-label={t('nav.admin')}>
        {tabs.map(([href, key]) => (
          <a href={href} aria-current={view.path.startsWith(href) ? 'page' : undefined}>
            {t(key)}
          </a>
        ))}
        {may(view, 'admin') && (
          <a href="/admin/export" download>
            {t('admin.export')}
          </a>
        )}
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

/** Anything unknown becomes the smallest profile. */
const roleOf = (value: unknown): Role => ROLES.find((role) => role === value) ?? 'reader';

/** A role or a sign-in permission changed in the list. */
async function changePerson(db: Db, actor: Actor, form: FormData): Promise<void> {
  const id = chosen(String(form.get('person')), 'person');
  const role = form.get('role');
  if (role !== null) await setPersonRole(db, actor, id, roleOf(role));
  if (form.has('active')) await setPersonActive(db, actor, id, form.get('active') === '1');
}

export function adminRoutes({ db, env }: Deps): Hono<WebVars> {
  const app = new Hono<WebVars>();
  app.use(async (c, next) => {
    assertRole(c.get('actor'), 'manager');
    return next();
  });
  const back = (c: Http, page: string, done: Key) => c.redirect(`/admin/${page}?done=${done}`);

  const links = env.signIn === 'link';
  const peoplePage = async (
    c: Http<WebVars>,
    over: Partial<Pick<Parameters<typeof PeopleList>[0], 'sent' | 'entries'>> = {},
  ) => {
    const view = c.get('view');
    const [everyone, waiting] = await Promise.all([listPeople(db), neverSignedIn(db)]);
    const props = { view, everyone, waiting, links, url: env.publicUrl, ...over };
    return document(
      <Frame view={view} title="admin.people">
        <PeopleList {...props} />
      </Frame>,
    );
  };
  app.get('/people', async (c) => c.html(await peoplePage(c)));
  app.post('/people', async (c) => {
    const form = await c.req.formData();
    const actor = c.get('actor');
    if (form.has('person')) {
      await changePerson(db, actor, form);
      return back(c, 'people', 'done.saved');
    }
    const file = form.get('file');
    const pasted = String(form.get('csv') ?? '');
    const text = file instanceof File && file.size > 0 ? await file.text() : pasted;
    const role = roleOf(form.get('role') ?? 'member');
    const { invites, problems } = readInvites(c.get('view'), env, text);
    if (problems.length)
      return c.html(await peoplePage(c, { sent: { text, role, problems } }), 422);
    await invitePeople(db, actor, invites, role);
    if (!links) return back(c, 'people', 'done.invited');
    return showLinks(c, await waitingAmong(invites.map((x) => x.email.toLowerCase())));
  });

  /** Who was just invited and has not come in yet, themselves included when invited again. */
  async function waitingAmong(emails: string[]): Promise<number[]> {
    const [everyone, waiting] = await Promise.all([listPeople(db), neverSignedIn(db)]);
    return everyone.filter((p) => waiting.has(p.id) && emails.includes(p.email)).map((p) => p.id);
  }
  /** The links are in the answer itself: they must not be in an address or be shown again. */
  async function showLinks(c: Http<WebVars>, ids: number[]) {
    const entries: Entry[] = [];
    for (const id of ids) entries.push(await createLink(db, env, c.get('actor'), id));
    c.header('Cache-Control', 'no-store');
    return c.html(await peoplePage(c, { entries }));
  }
  app.post('/people/link', async (c) => {
    const form = await c.req.formData();
    return showLinks(c, [chosen(String(form.get('person')), 'person')]);
  });

  app.get('/export', async (c) => {
    assertRole(c.get('actor'), 'admin');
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
