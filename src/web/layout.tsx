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

type Children = { children?: unknown };

export function Layout({ view, title, children }: { view: View; title: string } & Children) {
  const { t, person, path } = view;
  const link = (href: string, key: Key, extra?: unknown) => (
    <a href={href} aria-current={path === href ? 'page' : undefined}>
      {t(key)}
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
        <link rel="stylesheet" href="/styles.css" />
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <script src="/app.js" defer />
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
              {link('/', 'nav.search')}
              {link(
                '/queue',
                'nav.queue',
                view.waiting > 0 ? <span class="count">{view.waiting}</span> : null,
              )}
              {link('/new', 'nav.new')}
              {person.role === 'admin' && link('/admin/people', 'nav.admin')}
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
