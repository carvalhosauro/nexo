// Joins two pages while going from one to the other. It runs before the first paint.
// Browsers without page transitions, and people who asked for less motion, just change page.
{
  const TITLE = 'nexo:title';
  const PLACE = 'nexo:place';
  const root = document.documentElement;
  let named = null;
  // Read now: the address loses this mark before the first paint.
  const answered = new URLSearchParams(location.search).has('done');

  /** How deep a page is: lists, then a feature, then a decision, then its versions and forms. */
  function depth(path) {
    if (/^\/d\/\d+\/./.test(path)) return 3;
    if (path.startsWith('/d/')) return 2;
    return path.startsWith('/f/') ? 1 : 0;
  }

  function name(el) {
    if (named) named.style.viewTransitionName = '';
    named = el ?? null;
    if (named) named.style.viewTransitionName = 'title';
  }

  /** The line of a list that leads to a page, when it is in sight. */
  function lineTo(path) {
    const line = document.querySelector(`main .row-title[href="${path}"]`);
    const at = line?.getBoundingClientRect();
    return at && at.bottom > 0 && at.top < innerHeight ? line : null;
  }

  /** The title that both pages show: a line of a list here, the heading there, or the reverse. */
  function shared(here, there) {
    if (depth(there) > depth(here)) return lineTo(there);
    return depth(there) < depth(here) ? document.querySelector('main h1') : null;
  }

  addEventListener('pageswap', ({ viewTransition, activation }) => {
    if (!viewTransition || !activation?.entry?.url) return;
    const there = new URL(activation.entry.url).pathname;
    const el = shared(location.pathname, there);
    name(el);
    if (el) sessionStorage.setItem(TITLE, location.pathname);
  });
  // The page may be kept to come back to it, so the name does not stay on it.
  addEventListener('pagehide', () => name(null));

  function join(viewTransition, from) {
    const given = sessionStorage.getItem(TITLE);
    sessionStorage.removeItem(TITLE);
    const [was, is] = [depth(from), depth(location.pathname)];
    if (was !== is) viewTransition.types.add(is > was ? 'deeper' : 'back');
    if (given !== from) return;
    name(is > was ? document.querySelector('main h1') : lineTo(from));
    viewTransition.finished.finally(() => name(null));
  }

  /** After an answer the same page comes back, at the height where the person was. */
  function keepPlace() {
    const [path, y] = (sessionStorage.getItem(PLACE) ?? '').split(' ');
    sessionStorage.removeItem(PLACE);
    if (path === location.pathname && answered && !location.hash) scrollTo(0, Number(y));
  }
  addEventListener('submit', (event) => {
    if (event.target.method !== 'post') return;
    sessionStorage.setItem(PLACE, `${location.pathname} ${scrollY}`);
  });

  if ('onpagereveal' in window) {
    addEventListener('pagereveal', ({ viewTransition }) => {
      keepPlace();
      const from = globalThis.navigation?.activation?.from?.url;
      if (viewTransition && from) join(viewTransition, new URL(from).pathname);
    });
  } else addEventListener('DOMContentLoaded', keepPlace);

  // Charts draw themselves the first time a page is seen, not on every visit.
  const seen = `nexo:seen:${location.pathname}`;
  if (!sessionStorage.getItem(seen)) {
    sessionStorage.setItem(seen, '1');
    root.dataset.fresh = '';
  }
}
