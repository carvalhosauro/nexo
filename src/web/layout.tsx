import { readFileSync } from 'node:fs';
import type { Context } from 'hono';
import { isKey, type Key, type Lang, pickLang, t } from '../i18n';
import type { Person } from '../people';

/** What every page needs to know about who is reading. */
export type View = {
  lang: Lang;
  timezone: string;
  person: Person | null;
  path: string;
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
  const lang = pickLang(over.person?.lang ?? null, c.req.header('accept-language'));
  return {
    lang,
    timezone: over.timezone,
    person: over.person ?? null,
    path: c.req.path,
    done: isDone(c.req.query('done')),
    waiting: over.waiting ?? 0,
    t: (key, vars) => t(lang, key, vars),
  };
}

const versions = new Map<string, string>();
/** The address changes with the content, so a new release never meets an old style or script. */
function asset(name: 'styles.css' | 'app.js'): string {
  let version = versions.get(name);
  if (!version) {
    version = Bun.hash(readFileSync(new URL(`./${name}`, import.meta.url))).toString(36);
    versions.set(name, version);
  }
  return `/${name}?v=${version}`;
}

const ICONS = {
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14m5 12 4 4',
  queue: 'M4 13h4l2 3h4l2-3h4M6 5h12l2 8v6H4v-6z',
  new: 'M12 5v14M5 12h14',
  admin: 'M4 7h9m4 0h3M4 17h3m4 0h9M15 5v4M9 15v4',
};

/** Only shown at phone width, above a short label. */
const Icon = ({ name }: { name: keyof typeof ICONS }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d={ICONS[name]} />
  </svg>
);

type Children = { children?: unknown };

export function Layout({ view, title, children }: { view: View; title: string } & Children) {
  const { t, person, path } = view;
  const link = (href: string, name: 'search' | 'queue' | 'new' | 'admin', extra?: unknown) => (
    <a
      href={href}
      aria-label={extra ? `${t(`nav.${name}`)}: ${view.waiting}` : t(`nav.${name}`)}
      aria-current={path === href ? 'page' : undefined}
    >
      <Icon name={name} />
      <span class="long">{t(`nav.${name}`)}</span>
      <span class="short">{t(`nav.short.${name}`)}</span>
      {extra}
    </a>
  );
  return (
    <html lang={view.lang}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="color-scheme" content="light dark" />
        <title>{title === t('app.name') ? title : `${title} · ${t('app.name')}`}</title>
        <link rel="stylesheet" href={asset('styles.css')} />
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <script src={asset('app.js')} defer />
      </head>
      <body>
        <a class="skip" href="#content">
          {t('nav.skip')}
        </a>
        <header class="top">
          <a class="brand" href="/">
            {t('app.name')}
          </a>
          {person && (
            <nav aria-label={t('nav.main')}>
              {link('/', 'search')}
              {link(
                '/queue',
                'queue',
                view.waiting > 0 ? <span class="count">{view.waiting}</span> : null,
              )}
              {link('/new', 'new')}
              {person.role === 'admin' && link('/admin/people', 'admin')}
            </nav>
          )}
        </header>
        <main id="content">{children}</main>
        {person && (
          <footer class="bottom">
            <span>{person.name}</span>
            <form method="post" action="/lang">
              <button
                class="plain"
                type="submit"
                name="lang"
                value={view.lang === 'en' ? 'pt-BR' : 'en'}
              >
                {t('nav.language')}
              </button>
            </form>
            <form method="post" action="/auth/logout">
              <button class="plain" type="submit">
                {t('nav.signOut')}
              </button>
            </form>
          </footer>
        )}
      </body>
    </html>
  );
}

export const document = (node: unknown) => `<!DOCTYPE html>${node}`;
