// ref-library → popover-picker. The same placement keeps row actions and
// confirmations attached to their triggers while the viewport changes.
const GAP_PX = 6;
const EDGE_PX = 8;
/** Below when it fits, or on the side with more room. */
function sideFor(panel, rect) {
  // On phones the soft keyboard can shrink only the visual viewport.
  const start = visualViewport?.offsetTop ?? 0;
  const end = start + (visualViewport?.height ?? innerHeight);
  const below = end - rect.bottom - GAP_PX - EDGE_PX;
  const above = rect.top - start - GAP_PX - EDGE_PX;
  const top = panel.offsetHeight > below && above > below;
  return { top, room: top ? above : below };
}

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
    const { top, room } = sideFor(panel, rect);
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
let going = null;
function notify(message, undo) {
  const action = toast.querySelector('[data-undo]');
  toast.querySelector('span').textContent = message;
  action.hidden = !undo;
  const dismiss = () => {
    if (toast.contains(document.activeElement)) origin.focus({ preventScroll: true });
    if (reduced.matches) toast.hidden = true;
    else going = toast.animate({ opacity: 0, translate: '0 0.5rem' }, 150);
    if (going) going.onfinish = () => (toast.hidden = true);
  };
  const origin = document.activeElement;
  action.onclick = () => {
    undo();
    dismiss();
  };
  toast.querySelector('[data-dismiss]').onclick = dismiss;
  document.querySelector('main .toast')?.remove();
  going?.cancel();
  going = null;
  toast.hidden = false;
  for (const animation of toast.getAnimations({ subtree: true })) animation.currentTime = 0;
}

for (const button of document.querySelectorAll('[data-copy]')) {
  button.hidden = false;
  button.addEventListener('click', async () => {
    const text = button.parentElement.querySelector('pre').textContent;
    try {
      await navigator.clipboard.writeText(text);
      notify(button.dataset.success);
    } catch {
      notify(button.dataset.error);
    }
  });
}

// Finds people by name while tagging. Whoever is already tagged stays in sight.
const plain = (text) => text.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
for (const field of document.querySelectorAll('[data-find]')) {
  field.hidden = false;
  const tags = [...field.parentElement.querySelectorAll('.tag')];
  field.addEventListener('input', () => {
    const wanted = plain(field.value.replace(/^@/, ''));
    for (const tag of tags) {
      tag.hidden = !tag.querySelector('input').checked && !plain(tag.textContent).includes(wanted);
    }
  });
  field.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    const found = tags.find((tag) => !tag.hidden && !tag.querySelector('input').checked);
    if (!field.value.trim() || !found) return;
    found.querySelector('input').click();
    field.value = '';
    field.dispatchEvent(new Event('input'));
  });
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
    const fade = (change) =>
      document.startViewTransition && !reduced.matches
        ? document.startViewTransition(change)
        : change();
    fade(() => {
      apply(next);
      notify(theme.dataset[next], () => fade(() => apply(previous)));
    });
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
