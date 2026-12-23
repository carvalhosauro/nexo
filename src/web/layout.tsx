import { readFileSync } from 'node:fs';
import type { Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { raw } from 'hono/html';
import { atLeast, type Role, type Status } from '../decisions/types';
import { isKey, type Key, type Lang, pickLang, t } from '../i18n';
import type { Person } from '../people';
import { Avatar } from './avatar';
import { Icon } from './icon';

/** What every page needs to know about who is reading. */
export type View = {
  lang: Lang;
  timezone: string;
  person: Person | null;
  path: string;
  status: string | undefined;
  theme: 'dark' | 'light' | undefined;
  /** What the last action did, shown once after it. */
  done: Key | null;
  /** How many answers this person owes. */
  waiting: number;
  /** Whether people get in with one-time links instead of an account elsewhere. */
  links: boolean;
  t: (key: Key, vars?: Record<string, string | number>) => string;
};

/** Whether whoever is reading has at least this profile. The rules check again on every write. */
export const may = ({ person }: View, role: Role): boolean =>
  person !== null && atLeast(person.role, role);

const isDone = (key = ''): Key | null => (key.startsWith('done.') && isKey(key) ? key : null);

export function makeView(
  c: Context,
  over: { person?: Person | null; timezone: string; waiting?: number; links?: boolean },
): View {
  const saved = getCookie(c, 'nexo_lang');
  const theme = getCookie(c, 'nexo_theme');
  const lang = pickLang(
    over.person?.lang ?? (saved === 'en' || saved === 'pt-BR' ? saved : null),
    c.req.header('accept-language'),
  );
  return {
    lang,
    timezone: over.timezone,
    person: over.person ?? null,
    path: c.req.path,
    status: c.req.query('status'),
    theme: theme === 'dark' || theme === 'light' ? theme : undefined,
    done: isDone(c.req.query('done')),
    waiting: over.waiting ?? 0,
    links: over.links ?? false,
    t: (key, vars) => t(lang, key, vars),
  };
}

export const STATUSES: Status[] = [
  'in_force',
  'awaiting',
  'open',
  'contested',
  'superseded',
  'revoked',
];

const versions = new Map<string, string>();
/** Whether an address has the version of the file that is being served. */
export const isCurrent = (name: Parameters<typeof asset>[0], version: string | undefined) =>
  asset(name) === `/${name}?v=${version}`;

/** The address changes with the content, so a new release never meets an old style or script. */
export function asset(
  name:
    | 'styles.css'
    | 'app.js'
    | 'travel.js'
    | 'panels.js'
    | 'pickers.js'
    | 'board.js'
    | 'icon.svg'
    | 'layers.svg',
): string {
  let version = versions.get(name);
  if (!version) {
    version = Bun.hash(readFileSync(new URL(`./${name}`, import.meta.url))).toString(36);
    versions.set(name, version);
  }
  return `/${name}?v=${version}`;
}

export function Brand({ view }: { view: View }) {
  return (
    <a class="brand" href="/">
      <img src={asset('icon.svg')} width="32" height="32" alt="" />
      {view.t('app.name')}
    </a>
  );
}

export function LanguageButton({ view }: { view: View }) {
  const next: Lang = view.lang === 'en' ? 'pt-BR' : 'en';
  return (
    <button type="submit" lang={next} name="lang" value={next}>
      <Icon name="globe" />
      {view.t('nav.language')}
    </button>
  );
}

const NAV_ICONS = {
  search: 'decisions',
  features: 'feature',
  timeline: 'history',
  queue: 'queue',
  new: 'new',
  admin: 'admin',
} as const;

type Signed = { view: View; person: Person };

function NavItem(props: {
  view: View;
  href: string;
  name: keyof typeof NAV_ICONS;
  active: boolean;
}) {
  const { view, href, name, active } = props;
  const { t, waiting } = view;
  return (
    <a href={href} aria-current={active ? 'page' : undefined} class={`nav-${name}`}>
      <Icon name={NAV_ICONS[name]} />
      <span class="long">{t(name === 'search' ? 'search.all' : `nav.${name}`)}</span>
      <span class="short">{t(`nav.short.${name}`)}</span>
      {name === 'queue' && waiting > 0 && <span class="count">{waiting}</span>}
    </a>
  );
}

const statusOf = ({ path, status }: View) => STATUSES.find((s) => path === '/' && s === status);

const inFeatures = (path: string) => path.startsWith('/features') || path.startsWith('/f/');

/** Where the page belongs, for the trail at the top. */
function placeOf({ path, t }: View): {
  icon: 'admin' | 'queue' | 'decisions' | 'feature' | 'history';
  href: string;
  name: string;
} {
  if (path.startsWith('/admin/')) {
    return { icon: 'admin', href: '/admin/people', name: t('nav.admin') };
  }
  if (path === '/queue') return { icon: 'queue', href: '/queue', name: t('nav.queue') };
  if (path === '/timeline') return { icon: 'history', href: path, name: t('nav.timeline') };
  if (inFeatures(path)) return { icon: 'feature', href: '/features', name: t('nav.features') };
  return { icon: 'decisions', href: '/', name: t('search.title') };
}

function Account({ view, person }: Signed) {
  const { t } = view;
  return (
    <details class="account">
      <summary aria-label={person.name || person.email}>
        <Avatar person={person} />
        <span class="username">{person.name}</span>
        <Icon name="down" />
      </summary>
      <div class="account-options">
        <span>
          {person.email}
          <br />
          {t(`role.${person.role}`)}
        </span>
        <a href="/welcome">
          <Icon name="check" />
          {t('welcome.nav')}
        </a>
        {view.links && (
          <a href="/my-link">
            <Icon name="link" />
            {t('myLink.title')}
          </a>
        )}
        <form method="post" action="/lang">
          <LanguageButton view={view} />
        </form>
        <form method="post" action="/auth/logout">
          <button type="submit">
            <Icon name="logout" />
            {t('nav.signOut')}
          </button>
        </form>
      </div>
    </details>
  );
}

function Sidebar({ view, person }: Signed) {
  const { t, path } = view;
  const status = statusOf(view);
  const browsing = path === '/' || path.startsWith('/d/');
  return (
    <header class="sidebar">
      <Brand view={view} />
      <a
        class="finder"
        href="/#q"
        aria-label={t('nav.search')}
        aria-keyshortcuts="/ Control+k Meta+k"
      >
        <Icon name="search" />
        {t('nav.search')}
        <kbd>/</kbd>
      </a>
      <nav aria-label={t('nav.main')}>
        <h2>{t('nav.workspace')}</h2>
        <NavItem view={view} href="/" name="search" active={browsing && !status} />
        <NavItem view={view} href="/features" name="features" active={inFeatures(path)} />
        <NavItem view={view} href="/timeline" name="timeline" active={path === '/timeline'} />
        <NavItem view={view} href="/queue" name="queue" active={path === '/queue'} />
        {may(view, 'member') && (
          <NavItem view={view} href="/new" name="new" active={path === '/new'} />
        )}
        {may(view, 'manager') && (
          <NavItem
            view={view}
            href="/admin/people"
            name="admin"
            active={path.startsWith('/admin/')}
          />
        )}
      </nav>
      <nav class="views" aria-label={t('nav.views')}>
        <h2>{t('nav.views')}</h2>
        {STATUSES.map((s) => (
          <a class={s} href={`/?status=${s}`} aria-current={status === s ? 'page' : undefined}>
            <Icon name={s} />
            {t(`status.${s}`)}
          </a>
        ))}
      </nav>
      <Account view={view} person={person} />
    </header>
  );
}

function Crumb({ view, title }: { view: View; title: string }) {
  const status = statusOf(view);
  const place = placeOf(view);
  const page = view.path === '/' || title === place.name ? null : title;
  const sub = status ? view.t(`status.${status}`) : page;
  return (
    <div class="crumb">
      <Icon name={place.icon} />
      <a href={place.href}>{place.name}</a>
      {sub && (
        <>
          <span aria-hidden="true">/</span>
          <strong>{sub}</strong>
        </>
      )}
    </div>
  );
}

/** What stays at the top while the page scrolls, besides its title. */
type Pinned = {
  /** Its state. */
  mark?: unknown;
  /** What can be done here. */
  actions?: unknown;
  /** The page has its own way to record a decision. */
  records?: boolean;
};

function TopBar({ view, title, mark, actions, records }: Pinned & { view: View; title: string }) {
  const { t, path } = view;
  return (
    <div class="bar">
      <div class={mark || actions ? 'context pinned' : 'context'}>
        <Crumb view={view} title={title} />
        {mark}
        {actions && <div class="actions">{actions}</div>}
      </div>
      <button
        type="button"
        class="theme"
        hidden
        aria-label={t('nav.theme')}
        data-tip={t('nav.theme')}
        data-light={t('theme.light')}
        data-dark={t('theme.dark')}
      >
        <Icon name="moon" />
        <Icon name="sun" />
      </button>
      {path !== '/new' && !records && may(view, 'member') && (
        <a class="button create" href="/new">
          <Icon name="new" />
          {t('nav.new')}
        </a>
      )}
    </div>
  );
}

const Feedback = ({ view: { t } }: { view: View }) => (
  <div role="status" aria-atomic="true" id="feedback">
    <div class="toast" hidden>
      <span />
      <button type="button" data-undo>
        {t('form.undo')}
      </button>
      <button type="button" data-dismiss aria-label={t('form.close')}>
        <Icon name="close" />
      </button>
    </div>
  </div>
);

const Confirmation = ({ view: { t } }: { view: View }) => (
  <div class="floating" id="confirm" popover="auto" role="dialog" aria-labelledby="question" hidden>
    <p id="question" />
    <div class="submit">
      <button type="button" class="second">
        {t('form.cancel')}
      </button>
      <button type="button" class="danger" />
    </div>
  </div>
);

const Workspace = ({ view, person, ...page }: Signed & Pinned & { title: string }) => (
  <>
    <Sidebar view={view} person={person} />
    <TopBar view={view} {...page} />
    <Feedback view={view} />
    {may(view, 'manager') && <Confirmation view={view} />}
  </>
);

/** Page transitions start with the content in place. Hono's own `link` drops `blocking`. */
const WHOLE_PAGE = raw('<link rel="expect" href="#content" blocking="render"/>');

export function Layout({
  view,
  title,
  children,
  ...pinned
}: Pinned & {
  view: View;
  title: string;
  children?: unknown;
}) {
  const { t, person } = view;
  return (
    <html lang={view.lang} data-theme={view.theme}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="color-scheme" content="light dark" />
        <title>
          {title} · {t('app.name')}
        </title>
        <link rel="stylesheet" href={asset('styles.css')} />
        <link rel="icon" href={asset('icon.svg')} type="image/svg+xml" />
        {person && <script src={asset('travel.js')} />}
        {person && WHOLE_PAGE}
        <script src={asset('app.js')} defer />
        {person && <script src={asset('panels.js')} defer />}
        {person && <script src={asset('pickers.js')} defer />}
      </head>
      <body class={person ? 'workspace' : view.path === '/login' ? 'signin' : 'guest'}>
        <a class="skip" href="#content">
          {t('nav.skip')}
        </a>
        {person ? (
          <Workspace view={view} person={person} title={title} {...pinned} />
        ) : (
          view.path !== '/login' && <Brand view={view} />
        )}
        <main id="content">{children}</main>
      </body>
    </html>
  );
}

export const document = (node: unknown) => `<!DOCTYPE html>${node}`;
