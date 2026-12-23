// Native links, forms and disclosures also work without this script.
const command = (event) => event.ctrlKey || event.metaKey;
const modified = (event) => command(event) || event.shiftKey || event.altKey;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
for (const group of document.querySelectorAll('[data-rows]')) {
  const button = group.querySelector('[data-add]');
  button.hidden = false;
  button.addEventListener('click', () => {
    const rows = group.querySelectorAll('.repeat');
    const row = rows[rows.length - 1].cloneNode(true);
    for (const field of row.querySelectorAll('input, textarea')) field.value = '';
    button.before(row);
    if (!reduced.matches) {
      row.animate(
        [
          { opacity: 0, height: '0px' },
          { opacity: 1, height: `${row.offsetHeight}px` },
        ],
        { duration: 240, easing: 'ease-out' },
      );
    }
    row.querySelector('input, select, textarea').focus();
  });
}

const guarded = document.querySelector('form[data-guard]');
const content = () => new URLSearchParams(new FormData(guarded)).toString();
const saved = guarded && content();
let leaving = false;
const dirty = () => guarded && !leaving && ('unsaved' in guarded.dataset || content() !== saved);

const confirmation = document.querySelector('#confirm');
let confirmed;
/** Asks before a button that is hard to undo. True while the question is open. */
function asksFirst(form, button) {
  if (!button?.dataset.confirm || !confirmation?.showPopover || confirmed === button) return false;
  confirmation.querySelector('p').textContent = button.dataset.confirm;
  const accept = confirmation.querySelector('.danger');
  accept.textContent = button.dataset.accept ?? button.textContent;
  accept.onclick = () => {
    confirmation.hidePopover();
    confirmed = button;
    form.requestSubmit(button);
    confirmed = null;
  };
  confirmation.querySelector('.second').onclick = () => confirmation.hidePopover();
  showFloating(confirmation, button);
  return true;
}

for (const form of document.querySelectorAll('form')) {
  form.addEventListener('submit', (event) => {
    const button = event.submitter;
    if (form.dataset.sent || asksFirst(form, button)) return event.preventDefault();
    if (form.method === 'post') form.dataset.sent = '1';
    (button ?? form.querySelector('[type=submit]'))?.setAttribute('aria-busy', 'true');
    if (form === guarded) leaving = true;
  });
}
addEventListener('beforeunload', (event) => {
  if (dirty()) event.preventDefault();
});

// A link out of a form with unsaved text asks first.
const leave = document.querySelector('#leave');
let target = '';
const staysHere = (link) =>
  link.hash && link.pathname === location.pathname && link.search === location.search;
addEventListener('click', (event) => {
  const link = event.target.closest('a[href]');
  if (!leave || !link || event.defaultPrevented || !dirty()) return;
  if (modified(event) || link.target === '_blank' || staysHere(link)) return;
  event.preventDefault();
  target = link.href;
  setOrigin(leave, link);
  leave.showModal();
});
leave?.addEventListener('click', (event) => {
  const choice = event.target === leave ? 'stay' : event.target.dataset.leave;
  if (!choice) return;
  leave.close();
  if (choice === 'save') guarded.requestSubmit();
  if (choice === 'go') {
    leaving = true;
    location.href = target;
  }
});

// A field with a problem inside a folded part must be visible to be fixed.
addEventListener(
  'invalid',
  (event) => {
    const folded = event.target.closest('details:not([open])');
    if (folded) folded.open = true;
  },
  true,
);

// Small dialogs grow out of the button that opened them. At phone width they are swiped away.
function setOrigin(pop, trigger) {
  const at = trigger.getBoundingClientRect();
  const x = at.x + at.width / 2 - innerWidth / 2;
  const y = at.y + at.height / 2 - innerHeight / 2;
  pop.style.setProperty('--from', `calc(50% + ${x}px) calc(50% + ${y}px)`);
}

for (const button of document.querySelectorAll('[popovertarget]:not([popovertargetaction])')) {
  button.addEventListener('click', () =>
    setOrigin(document.getElementById(button.getAttribute('popovertarget')), button),
  );
}
// A place on the map opens its summary. Without this, or in a new tab, it opens the feature.
for (const link of document.querySelectorAll('[data-pop]')) {
  link.addEventListener('click', (event) => {
    const pop = document.getElementById(link.dataset.pop);
    if (!pop.showPopover || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    setOrigin(pop, link);
    pop.showPopover();
    pop.querySelector('button').focus({ preventScroll: true });
    pop.addEventListener(
      'toggle',
      () => pop.contains(document.activeElement) || link.focus({ preventScroll: true }),
      { once: true, capture: true },
    );
  });
}
for (const head of document.querySelectorAll('.pop-head')) {
  const pop = head.parentElement;
  let start = null;
  head.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' || event.target.closest('button')) return;
    start = { y: event.clientY, at: event.timeStamp };
    head.setPointerCapture(event.pointerId);
    pop.style.transition = 'none';
  });
  head.addEventListener('pointermove', (event) => {
    if (start && !reduced.matches)
      pop.style.transform = `translateY(${Math.max(0, event.clientY - start.y)}px)`;
  });
  const end = (event) => {
    if (!start) return;
    const far = event.clientY - start.y;
    const fast = far / (event.timeStamp - start.at) > 0.4;
    start = null;
    pop.style.transition = '';
    pop.style.transform = '';
    if (event.type === 'pointerup' && (far > pop.offsetHeight / 4 || (fast && far > 20))) {
      pop.hidePopover();
    }
  };
  head.addEventListener('pointerup', end);
  head.addEventListener('pointercancel', end);
}

// The message about the last action must not come back with a reload.
const here = new URL(location.href);
if (here.searchParams.has('done')) {
  here.searchParams.delete('done');
  history.replaceState(null, '', here);
}
const focusSearch = () => {
  if (location.hash === '#q') document.querySelector('#q')?.focus();
};
addEventListener('hashchange', focusSearch);
focusSearch();
document.querySelector('.finder')?.addEventListener('click', (event) => {
  const input = document.querySelector('#q');
  if (input && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
    event.preventDefault();
    input.focus();
  }
});

// A page that takes long to answer shows that the click was heard.
const GIVE_UP_MS = 10_000;
const root = document.documentElement;
const settle = () => delete root.dataset.going;
addEventListener('click', (event) => {
  const link = event.target.closest('a[href]');
  if (!link || event.defaultPrevented || modified(event)) return;
  if (link.target || link.hasAttribute('download')) return;
  if (link.origin !== location.origin || staysHere(link)) return;
  root.dataset.going = '';
  setTimeout(settle, GIVE_UP_MS);
});

// Coming back with the browser's button must not leave the forms locked.
addEventListener('pageshow', () => {
  settle();
  leaving = false;
  for (const form of document.querySelectorAll('form[data-sent]')) delete form.dataset.sent;
  for (const button of document.querySelectorAll('[aria-busy]'))
    button.removeAttribute('aria-busy');
});

const save = guarded?.querySelector('button[type=submit]');
if (save) {
  save.setAttribute('aria-keyshortcuts', 'Control+s Meta+s');
  save.title = `${save.textContent} (Ctrl / ⌘ + S)`;
}
function seeksSearch(event) {
  if (command(event)) return event.key === 'k';
  return event.key === '/' && !/^(input|textarea|select)$/i.test(event.target.tagName);
}
addEventListener('keydown', (event) => {
  if (event.isComposing || document.querySelector('dialog[open], :is(:popover-open)')) return;
  if (command(event) && event.key === 's' && guarded) {
    event.preventDefault();
    guarded.requestSubmit(save);
  }
  if (!seeksSearch(event) || !document.body.classList.contains('workspace')) return;
  event.preventDefault();
  const search = document.querySelector('#q');
  if (search) search.focus();
  else if (!dirty()) location.href = '/#q';
});

const account = document.querySelector('.account');
for (const menu of document.querySelectorAll('.account, .menu')) {
  addEventListener('click', (event) => {
    // The option that was chosen opens something else, so the list steps aside.
    if (!menu.contains(event.target) || event.target.closest('.menu-options')) menu.open = false;
  });
  addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menu.open) {
      menu.open = false;
      menu.querySelector('summary').focus();
    }
  });
}

/** The list an element belongs to, for moving with the arrow keys. */
function siblingsOf(el) {
  const options = el.closest('.menu[open]');
  if (options) return options.querySelectorAll('.menu-options > *');
  if (el.closest('.account') && account.open) return account.querySelectorAll('button');
  const rowMenu = el.closest('#row-menu');
  if (rowMenu) return rowMenu.querySelectorAll('button, a');
  if (el.matches('.row-title')) return document.querySelectorAll('.row-title');
  return el.matches('nav a') ? el.closest('nav').querySelectorAll('a') : [];
}

/** The ends meet. From outside the list, down starts at the top and up at the bottom. */
function nextOf(items, el, key) {
  const i = items.indexOf(el);
  if (key === 'Home' || (i < 0 && key === 'ArrowDown')) return items[0];
  if (key === 'End' || i < 0) return items.at(-1);
  return items.at((i + (key === 'ArrowDown' ? 1 : -1)) % items.length);
}

function foldFilters(filters) {
  filters.open = false;
  filters.querySelector('summary').focus();
}

// Arrow keys complement normal tab order and keep native text editing intact.
addEventListener('keydown', (event) => {
  if (modified(event)) return;
  const el = event.target;
  const filters = el.closest('.filters[open]');
  if (event.key === 'Escape' && filters && !el.matches('select')) return foldFilters(filters);
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  const visible = Array.from(siblingsOf(el)).filter((item) => item.getClientRects().length);
  if (!visible.length) return;
  event.preventDefault();
  nextOf(visible, el, event.key).focus();
});
