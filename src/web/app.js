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

let dirty = false;
for (const form of document.querySelectorAll('form')) {
  if ('guard' in form.dataset) form.addEventListener('input', () => (dirty = true));
  form.addEventListener('submit', (event) => {
    if (form.dataset.sent) return event.preventDefault();
    if (form.method !== 'post') return;
    form.dataset.sent = '1';
    dirty = false;
  });
}
addEventListener('beforeunload', (event) => {
  if (dirty) event.preventDefault();
});
// Coming back with the browser's button must not leave the forms locked.
addEventListener('pageshow', () => {
  for (const form of document.querySelectorAll('form')) delete form.dataset.sent;
});

addEventListener('keydown', (event) => {
  const save = document.querySelector('form[data-guard]');
  if ((event.ctrlKey || event.metaKey) && event.key === 's' && save) {
    event.preventDefault();
    save.requestSubmit();
  }
  const typing = /^(input|textarea|select)$/i.test(event.target.tagName);
  const search = document.querySelector('input[type=search]');
  if (event.key === '/' && !typing && !event.ctrlKey && !event.metaKey && search) {
    event.preventDefault();
    search.focus();
  }
});
