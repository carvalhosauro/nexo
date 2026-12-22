// The pages work without this. It adds rows, guards typed text and stops double sends.
for (const group of document.querySelectorAll('[data-rows]')) {
  const button = group.querySelector('[data-add]');
  button.hidden = false;
  button.addEventListener('click', () => {
    const rows = group.querySelectorAll('.repeat');
    const row = rows[rows.length - 1].cloneNode(true);
    for (const field of row.querySelectorAll('input, textarea')) field.value = '';
    button.before(row);
    row.querySelector('input, select, textarea').focus();
  });
}

const guarded = document.querySelector('form[data-guard]');
const content = () => new URLSearchParams(new FormData(guarded)).toString();
const saved = guarded && content();
let leaving = false;
const dirty = () => guarded && !leaving && ('unsaved' in guarded.dataset || content() !== saved);

for (const form of document.querySelectorAll('form')) {
  form.addEventListener('submit', (event) => {
    if (form.dataset.sent) return event.preventDefault();
    if (form.method !== 'post') return;
    form.dataset.sent = '1';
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
  if (!leave || !link || elsewhere || link.hash || !dirty()) return;
  event.preventDefault();
  target = link.href;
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
for (const button of document.querySelectorAll('[popovertarget]')) {
  button.addEventListener('click', () => {
    const at = button.getBoundingClientRect();
    const [x, y] = [at.x + at.width / 2 - innerWidth / 2, at.y + at.height / 2 - innerHeight / 2];
    const pop = document.getElementById(button.getAttribute('popovertarget'));
    if (!pop.contains(button))
      pop.style.setProperty('--from', `calc(50% + ${x}px) calc(50% + ${y}px)`);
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
    if (start) pop.style.transform = `translateY(${Math.max(0, event.clientY - start.y)}px)`;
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
if (here.hash === '#q') document.querySelector('#q')?.focus();

// Coming back with the browser's button must not leave the forms locked.
addEventListener('pageshow', () => {
  for (const form of document.querySelectorAll('form')) delete form.dataset.sent;
});

addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === 's' && guarded) {
    event.preventDefault();
    guarded.requestSubmit();
  }
  const typing = /^(input|textarea|select)$/i.test(event.target.tagName);
  const find = event.key === '/' && !typing && !event.ctrlKey && !event.metaKey;
  const jump = event.key === 'k' && (event.ctrlKey || event.metaKey);
  if (find || jump) {
    event.preventDefault();
    const search = document.querySelector('#q');
    if (search) search.focus();
    else if (!dirty()) location.href = '/#q';
  }
});
