import { readFileSync } from 'node:fs';
import type { Context } from 'hono';
import { getCookie } from 'hono/cookie';
import type { Status } from '../decisions/types';
import { isKey, type Key, type Lang, pickLang, t } from '../i18n';
import type { Person } from '../people';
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
  t: (key: Key, vars?: Record<string, string | number>) => string;
};

const isDone = (key = ''): Key | null => (key.startsWith('done.') && isKey(key) ? key : null);

export function makeView(
  c: Context,
  over: { person?: Person | null; timezone: string; waiting?: number },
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
/** The address changes with the content, so a new release never meets an old style or script. */
export function asset(
  name: 'styles.css' | 'app.js' | 'pickers.js' | 'icon.svg' | 'layers.svg',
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

function Workspace({ view, title }: { view: View; title: string }) {
  const { t, person, path } = view;
  if (!person) return null;
  const admin = path.startsWith('/admin/');
  const status = STATUSES.find((s) => path === '/' && s === view.status);
  const navItem = (href: string, name: 'search' | 'queue' | 'new' | 'admin', active: boolean) => (
    <a href={href} aria-current={active ? 'page' : undefined} class={`nav-${name}`}>
      <Icon name={name === 'search' ? 'decisions' : name} />
      <span class="long">{name === 'search' ? t('search.all') : t(`nav.${name}`)}</span>
      <span class="short">{t(`nav.short.${name}`)}</span>
      {name === 'queue' && view.waiting > 0 && <span class="count">{view.waiting}</span>}
    </a>
  );
  const section = admin ? t('nav.admin') : path === '/queue' ? t('nav.queue') : t('search.title');
  const sub = status ? t(`status.${status}`) : path === '/' || title === section ? null : title;
  return (
    <>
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
          {navItem(
            '/',
            'search',
            !status && (path === '/' || path.startsWith('/d/') || path.startsWith('/f/')),
          )}
          {navItem('/queue', 'queue', path === '/queue')}
          {navItem('/new', 'new', path === '/new')}
          {person.role === 'admin' && navItem('/admin/people', 'admin', admin)}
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
        <details class="account">
          <summary aria-label={person.name || person.email}>
            <span class="avatar" aria-hidden="true">
              {Array.from(person.name)[0]?.toUpperCase()}
            </span>
            <span class="username">{person.name}</span>
            <Icon name="down" />
          </summary>
          <div class="account-options">
            <span>{person.email}</span>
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
      </header>
      <div class="bar">
        <div class="crumb">
          <Icon name={admin ? 'admin' : path === '/queue' ? 'queue' : 'decisions'} />
          <a href={admin ? '/admin/people' : path === '/queue' ? '/queue' : '/'}>{section}</a>
          {sub && (
            <>
              <span aria-hidden="true">/</span>
              <strong>{sub}</strong>
            </>
          )}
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
        {path !== '/new' && (
          <a class="button create" href="/new">
            <Icon name="new" />
            {t('nav.new')}
          </a>
        )}
      </div>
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
      {person.role === 'admin' && (
        <div
          class="floating"
          id="confirm"
          popover="auto"
          role="dialog"
          aria-labelledby="question"
          hidden
        >
          <p id="question" />
          <div class="submit">
            <button type="button" class="second">
              {t('form.cancel')}
            </button>
            <button type="button" class="danger" />
          </div>
        </div>
      )}
    </>
  );
}

export function Layout({
  view,
  title,
  children,
}: {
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
        <script src={asset('app.js')} defer />
        {person && <script src={asset('pickers.js')} defer />}
      </head>
      <body class={person ? 'workspace' : view.path === '/login' ? 'signin' : 'guest'}>
        <a class="skip" href="#content">
          {t('nav.skip')}
        </a>
        {person ? (
          <Workspace view={view} title={title} />
        ) : (
          view.path !== '/login' && <Brand view={view} />
        )}
        <main id="content">{children}</main>
      </body>
    </html>
  );
}

export const document = (node: unknown) => `<!DOCTYPE html>${node}`;
