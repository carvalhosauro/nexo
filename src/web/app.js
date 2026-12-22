// Native links, forms and disclosures also work without this script.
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
for (const form of document.querySelectorAll('form')) {
  form.addEventListener('submit', (event) => {
    if (form.dataset.sent) return event.preventDefault();
    const button = event.submitter;
    if (button?.dataset.confirm && confirmation?.showPopover && confirmed !== button) {
      event.preventDefault();
      confirmation.querySelector('p').textContent = button.dataset.confirm;
      const accept = confirmation.querySelector('.danger');
      accept.textContent = button.textContent;
      accept.onclick = () => {
        confirmation.hidePopover();
        confirmed = button;
        form.requestSubmit(button);
        confirmed = null;
      };
      confirmation.querySelector('.second').onclick = () => confirmation.hidePopover();
      showFloating(confirmation, button);
      return;
    }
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
addEventListener('click', (event) => {
  const link = event.target.closest('a[href]');
  const elsewhere = event.ctrlKey || event.metaKey || event.shiftKey || link?.target === '_blank';
  if (!leave || !link || elsewhere || event.defaultPrevented || !dirty()) return;
  if (link.hash && link.pathname === location.pathname && link.search === location.search) return;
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

// Coming back with the browser's button must not leave the forms locked.
addEventListener('pageshow', () => {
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
addEventListener('keydown', (event) => {
  if (event.isComposing || document.querySelector('dialog[open], :is(:popover-open)')) return;
  if ((event.ctrlKey || event.metaKey) && event.key === 's' && guarded) {
    event.preventDefault();
    guarded.requestSubmit(save);
  }
  const typing = /^(input|textarea|select)$/i.test(event.target.tagName);
  const find = event.key === '/' && !typing && !event.ctrlKey && !event.metaKey;
  const jump = event.key === 'k' && (event.ctrlKey || event.metaKey);
  if ((find || jump) && document.body.classList.contains('workspace')) {
    event.preventDefault();
    const search = document.querySelector('#q');
    if (search) search.focus();
    else if (!dirty()) location.href = '/#q';
  }
});

const account = document.querySelector('.account');
if (account) {
  addEventListener('click', (event) => {
    if (!account.contains(event.target)) account.open = false;
  });
  addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && account.open) {
      account.open = false;
      account.querySelector('summary').focus();
    }
  });
}

// Arrow keys complement normal tab order and keep native text editing intact.
addEventListener('keydown', (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const el = event.target;
  if (event.key === 'Escape' && el.closest('.filters[open]') && !el.matches('select')) {
    const filters = el.closest('.filters');
    filters.open = false;
    filters.querySelector('summary').focus();
    return;
  }
  const down = event.key === 'ArrowDown';
  if (!down && !['ArrowUp', 'Home', 'End'].includes(event.key)) return;
  let items;
  if (el.closest('.account') && account.open) items = account.querySelectorAll('button');
  else if (el.closest('#row-menu')) items = el.closest('#row-menu').querySelectorAll('button, a');
  else if (el.matches('.row-title')) items = document.querySelectorAll('.row-title');
  else if (el.matches('nav a')) items = el.closest('nav').querySelectorAll('a');
  else return;
  const visible = Array.from(items).filter((item) => item.getClientRects().length);
  if (!visible.length) return;
  event.preventDefault();
  const i = visible.indexOf(el);
  let next = (i + (down ? 1 : -1)) % visible.length;
  if (event.key === 'Home' || (i < 0 && down)) next = 0;
  if (event.key === 'End' || (i < 0 && !down)) next = -1;
  visible.at(next).focus();
});

// ref-library → popover-picker. The same placement keeps row actions and
// confirmations attached to their triggers while the viewport changes.
const GAP_PX = 6;
const EDGE_PX = 8;
function showFloating(panel, trigger, point) {
  panel.hidden = false;
  trigger.focus({ preventScroll: true });
  panel.showPopover({ source: trigger });
  const field = panel.querySelector('[role=combobox]');
  function position() {
    const rect = point ?? trigger.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > innerHeight) {
      panel.hidePopover();
      return;
    }
    panel.style.maxHeight = '';
    // On phones the soft keyboard can shrink only the visual viewport.
    const start = visualViewport?.offsetTop ?? 0;
    const end = start + (visualViewport?.height ?? innerHeight);
    const below = end - rect.bottom - GAP_PX - EDGE_PX;
    const above = rect.top - start - GAP_PX - EDGE_PX;
    const top = panel.offsetHeight > below && above > below;
    const room = top ? above : below;
    if (panel.offsetHeight > room) panel.style.maxHeight = `${Math.max(0, room)}px`;
    const width = panel.offsetWidth;
    const anchor = field || point ? rect.left : rect.right - width;
    const x = Math.max(EDGE_PX, Math.min(anchor, innerWidth - width - EDGE_PX));
    const y = top ? rect.top - panel.offsetHeight - GAP_PX : rect.bottom + GAP_PX;
    const origin = Math.min(width, Math.max(0, rect.left + rect.width / 2 - x));
    panel.style.left = `${x}px`;
    panel.style.top = `${y}px`;
    panel.style.transformOrigin = `${origin}px ${top ? 'bottom' : 'top'}`;
    panel.dataset.side = top ? 'top' : 'bottom';
  }
  function scroll(event) {
    if (panel.contains(event.target)) return;
    if (point) panel.hidePopover();
    else position();
  }
  addEventListener('scroll', scroll, true);
  addEventListener('resize', position);
  visualViewport?.addEventListener('resize', position);
  visualViewport?.addEventListener('scroll', position);
  panel.addEventListener(
    'beforetoggle',
    () => {
      removeEventListener('scroll', scroll, true);
      removeEventListener('resize', position);
      visualViewport?.removeEventListener('resize', position);
      visualViewport?.removeEventListener('scroll', position);
    },
    { once: true },
  );
  position();
  (field ?? panel.querySelector('button')).focus({ preventScroll: true });
  return position;
}

const menu = document.querySelector('#row-menu');
if (menu?.showPopover) {
  const copy = menu.querySelector('button');
  const open = menu.querySelector('[target]');
  let current;
  for (const button of document.querySelectorAll('.row-actions')) {
    const row = button.closest('.decision-row');
    const link = row.querySelector('.row-title');
    button.hidden = false;
    button.popoverTargetElement = menu;
    function show(point) {
      if (menu.matches(':popover-open')) {
        menu.hidePopover();
        if (current === button && !point) return;
      }
      current = button;
      open.href = link.href;
      menu.querySelector('[data-history]').href = `${link.href}/history`;
      showFloating(menu, button, point);
      button.setAttribute('aria-expanded', 'true');
    }
    button.addEventListener('click', (event) => {
      event.preventDefault();
      show();
    });
    row.addEventListener('contextmenu', (event) => {
      if (event.shiftKey || event.target.closest('.meta, button') || getSelection().toString())
        return;
      event.preventDefault();
      show(event.button === 2 ? new DOMRect(event.clientX, event.clientY) : null);
    });
  }
  menu.addEventListener('beforetoggle', (event) => {
    if (event.newState === 'closed') current.setAttribute('aria-expanded', 'false');
  });
  menu.addEventListener('click', (event) => {
    if (event.target.closest('a')) menu.hidePopover();
  });
  copy.addEventListener('click', async () => {
    menu.hidePopover();
    try {
      await navigator.clipboard.writeText(open.href);
      notify(copy.dataset.success);
    } catch {
      notify(copy.dataset.error);
    }
  });
}

const toast = document.querySelector('#feedback .toast');
function notify(message, undo) {
  const action = toast.querySelector('[data-undo]');
  toast.querySelector('span').textContent = message;
  action.hidden = !undo;
  const dismiss = () => {
    if (toast.contains(document.activeElement)) origin.focus({ preventScroll: true });
    toast.hidden = true;
  };
  const origin = document.activeElement;
  action.onclick = () => {
    undo();
    dismiss();
  };
  toast.querySelector('[data-dismiss]').onclick = dismiss;
  document.querySelector('main .toast')?.remove();
  toast.hidden = false;
  for (const animation of toast.getAnimations()) animation.currentTime = 0;
}

const theme = document.querySelector('.theme');
if (theme) {
  theme.hidden = false;
  const root = document.documentElement;
  function apply(value) {
    theme.classList.add('switched');
    if (value) root.dataset.theme = value;
    else delete root.dataset.theme;
    // biome-ignore lint/suspicious/noDocumentCookie: the preference must also work on HTTP intranets.
    document.cookie = `nexo_theme=${value ?? ''}; Path=/; Max-Age=${value ? 31536000 : 0}; SameSite=Lax`;
  }
  theme.addEventListener('click', () => {
    const previous = root.dataset.theme;
    const next = getComputedStyle(root).colorScheme === 'dark' ? 'light' : 'dark';
    apply(next);
    notify(theme.dataset[next], () => apply(previous));
  });
}

// ref-library → warm-tooltips. Keyboard focus and hover share one delay per group.
const TIP_DELAY_MS = 450;
const TIP_WARM_MS = 40;
const TIP_COOL_MS = 700;
for (const group of document.querySelectorAll('.steps, .bar, .rows:has(.row-actions)')) {
  group.style.setProperty('--tip-delay', `${TIP_DELAY_MS}ms`);
  group.style.setProperty('--tip-warm', `${TIP_WARM_MS}ms`);
  let warmTimer, coolTimer, hovered, focused;
  function update(event) {
    if (event.pointerType === 'touch') return;
    const trigger = event.target.closest('[data-tip]');
    if (!trigger || trigger.contains(event.relatedTarget)) return;
    const entering = event.type === 'pointerover' || event.type === 'focusin';
    if (event.type.startsWith('focus')) focused = entering && trigger.matches(':focus-visible');
    else hovered = entering;
    clearTimeout(coolTimer);
    if (!hovered && !focused) {
      clearTimeout(warmTimer);
      coolTimer = setTimeout(() => group.classList.remove('tips-warm'), TIP_COOL_MS);
    } else if (entering) {
      group.classList.remove('tips-dismissed');
      clearTimeout(warmTimer);
      warmTimer = setTimeout(() => group.classList.add('tips-warm'), TIP_DELAY_MS);
    }
  }
  for (const type of ['pointerover', 'pointerout', 'focusin', 'focusout']) {
    group.addEventListener(type, update);
  }
  function dismiss() {
    clearTimeout(warmTimer);
    group.classList.add('tips-dismissed');
  }
  group.addEventListener('click', dismiss);
  addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && (hovered || focused)) dismiss();
  });
}
