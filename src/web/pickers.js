// ref-library → sibling-switcher and popover-picker share a listbox. The
// underlying title, links, selects and new-feature fields work without this.
const picker = document.querySelector('#picker');
const orderKey = 'nexo:decision-order';

// Pass only the order to the next page in this tab. Titles and status are
// always read from the authenticated server, never from browser storage.
function rememberOrder(path, ids) {
  try {
    sessionStorage.setItem(orderKey, JSON.stringify({ path, ids }));
  } catch {
    // Storage is optional. Direct visits use the recent decisions list.
  }
}

function takeOrder() {
  if (history.state?.decisionOrder) return history.state.decisionOrder;
  try {
    const order = JSON.parse(sessionStorage.getItem(orderKey));
    sessionStorage.removeItem(orderKey);
    if (
      order?.path === location.pathname &&
      Array.isArray(order.ids) &&
      order.ids.every((id) => Number.isSafeInteger(id) && id > 0)
    ) {
      history.replaceState({ ...history.state, decisionOrder: order.ids }, '');
      return order.ids;
    }
  } catch {
    // Storage may be disabled.
  }
  return [];
}

document.addEventListener('click', (event) => {
  const link = event.target.closest('a.row-title');
  if (!link || modified(event)) return;
  const ids = Array.from(document.querySelectorAll('a.row-title'), (a) =>
    Number(a.pathname.split('/')[2]),
  );
  rememberOrder(link.pathname, [...new Set(ids)]);
});

function searchableList(panel) {
  const input = panel.querySelector('input');
  const list = panel.querySelector('[role=listbox]');
  const status = panel.querySelector('[role=status]');
  const template = panel.querySelector('template').content;
  let owner, position, active, shown;
  const fold = (text) => text.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

  function mark(index) {
    list.children[active]?.setAttribute('aria-selected', 'false');
    active = index;
    const row = list.children[index];
    if (!row) return input.removeAttribute('aria-activedescendant');
    row.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', row.id);
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight;
  }

  function render(initial, message = '') {
    const text = input.value.trim();
    const query = fold(text);
    shown = owner.items.filter((item) => !query || fold(item.search).includes(query));
    if (
      query &&
      owner.create &&
      !owner.items.some((item) => fold(item.name) === query || fold(item.search) === query)
    ) {
      shown.push({ create: text, title: panel.dataset.create.replace('{name}', () => text) });
    }
    const rows = shown.map((item, index) => {
      const row = template.firstElementChild.cloneNode(true);
      row.id = `pick-${index}`;
      row.dataset.index = index;
      row.querySelector('strong').textContent = item.title;
      row.querySelector('small').textContent = item.sub ?? '';
      if (item.create) row.classList.add('create-option');
      if (item.id === owner.current()) row.setAttribute('aria-current', 'true');
      return row;
    });
    list.replaceChildren(...rows);
    status.hidden = rows.length > 0;
    status.textContent = message || panel.dataset.empty;
    position?.();
    const current = initial ? shown.findIndex((item) => item.id === owner.current()) : 0;
    mark(Math.max(0, current));
  }

  function close() {
    panel.hidePopover();
  }
  function choose(index) {
    const item = shown[index];
    if (!item) return;
    const source = owner;
    close();
    source.button.focus({ preventScroll: true });
    source.choose(item);
  }
  panel.addEventListener('beforetoggle', (event) => {
    if (event.newState === 'open') return;
    owner.button.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-expanded', 'false');
    owner = position = null;
  });
  input.addEventListener('input', () => render(false, owner.message));
  const moves = {
    ArrowDown: (n) => (active + 1) % n,
    ArrowUp: (n) => (active + n - 1) % n,
    Home: () => 0,
    End: (n) => n - 1,
  };
  input.addEventListener('keydown', (event) => {
    const { key } = event;
    if (event.isComposing) return;
    if (Object.hasOwn(moves, key)) {
      if (shown.length) mark(moves[key](shown.length));
    } else if (key === 'Enter') choose(active);
    else if (key === 'Escape' || key === 'Tab') close();
    else return;
    // Tab closes the list and still moves on.
    if (key !== 'Tab') event.preventDefault();
  });
  list.addEventListener('click', (event) => {
    const row = event.target.closest('[role=option]');
    if (row) choose(Number(row.dataset.index));
  });

  async function show(source) {
    const { button } = source;
    owner = source;
    input.value = '';
    if (source.label) {
      input.setAttribute('aria-label', source.label);
      list.setAttribute('aria-label', source.label);
    }
    input.maxLength = source.create ? 120 : 500;
    button.setAttribute('aria-expanded', 'true');
    input.setAttribute('aria-expanded', 'true');
    if (source.load) {
      source.message = panel.dataset.loading;
      source.items = [];
    }
    render(true, source.message);
    position = showFloating(panel, button);
    mark(active);
    if (source.load) {
      await source.load();
      if (owner === source) render(!input.value, source.message);
    }
  }

  return function attach(source) {
    const { button } = source;
    button.type = 'button';
    button.append(template.querySelector('.icon-down').cloneNode(true));
    button.setAttribute('aria-haspopup', 'listbox');
    button.setAttribute('aria-controls', list.id);
    button.setAttribute('aria-expanded', 'false');
    button.popoverTargetElement = panel;
    button.addEventListener('click', async (event) => {
      event.preventDefault();
      if (owner === source) return close();
      if (owner) close();
      await show(source);
    });
  };
}

function setupSelect(select, attach) {
  const field = select.closest('.field');
  const button = document.createElement('button');
  button.className = 'pick-field';
  button.id = `pick-${select.name}`;
  field.htmlFor = button.id;
  const value = document.createElement('span');
  button.append(value);
  const label = field.querySelector('span').textContent;
  const feature = select.name === 'feature';
  const extra = feature ? document.querySelector('.quick-feature') : null;
  const draft = extra?.querySelector('[name=new_feature]');
  const items = Array.from(select.options, (option) => {
    const title = option.text;
    return {
      id: option.value,
      title,
      name: feature ? title.split(' › ').at(-1) : title,
      search: title,
    };
  });

  function sync() {
    const staged = draft?.value.trim();
    value.textContent = staged
      ? `${picker.dataset.new} · ${staged}`
      : select.selectedOptions[0]?.text;
    button.setAttribute('aria-label', `${label}, ${value.textContent}`);
    button.classList.toggle('staged', Boolean(staged));
  }
  attach({
    button,
    label,
    items,
    create: Boolean(extra),
    current: () => (draft?.value.trim() ? null : select.value),
    choose(item) {
      if (draft) {
        draft.value = item.create ?? '';
        extra.open = Boolean(item.create);
        const warning = extra.querySelector('[role=alert]');
        if (warning) warning.hidden = true;
      }
      select.value = item.id ?? '';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      if (item.create) requestAnimationFrame(() => extra.querySelector('select').focus());
    },
  });
  if (draft) draft.addEventListener('input', sync);
  select.addEventListener('change', sync);
  addEventListener('pageshow', sync);
  sync();
  select.hidden = true;
  select.after(button);
}

/** Typing, or answering something that is open. */
const busy = (el) =>
  el.closest('input, select, textarea, [contenteditable]') ||
  document.querySelector(':popover-open, dialog[open], .account[open]');

function setupSwitcher(heading, attach) {
  const current = Number(heading.dataset.decision);
  const ids = takeOrder();
  const button = document.createElement('button');
  button.className = 'pick-title';
  button.setAttribute('aria-label', `${heading.textContent}, ${heading.dataset.switch}`);
  const text = document.createElement('span');
  text.append(...heading.childNodes);
  button.append(text);
  heading.append(button);
  const steps = document.querySelector('.steps');
  steps.hidden = ids.length === 1;
  const suffix = location.pathname.endsWith('/history') ? '/history' : '';

  function go(id) {
    if (id === current) return;
    const path = `/d/${id}${suffix}`;
    rememberOrder(path, ids);
    location.assign(path);
  }

  async function labels(batch) {
    const query = batch.length ? `?ids=${batch.join(',')}` : '';
    const response = await fetch(`/d/${current}/siblings${query}`);
    if (!response.ok) throw new Error();
    return response.json();
  }

  async function loadLabels() {
    const rows = [];
    if (!ids.length) {
      rows.push(...(await labels([])));
      ids.push(...rows.map((row) => row.id));
    } else {
      for (let i = 0; i < ids.length; i += 100) {
        rows.push(...(await labels(ids.slice(i, i + 100))));
      }
    }
    steps.hidden = ids.length < 2;
    source.items = rows.map((row) => ({ ...row, search: `${row.title} ${row.sub}` }));
    source.message = '';
  }

  let loading;
  const source = {
    button,
    items: [],
    current: () => current,
    choose: (item) => go(item.id),
    load() {
      loading ??= loadLabels()
        .catch(() => {
          source.message = picker.dataset.error;
        })
        .finally(() => {
          loading = null;
        });
      return loading;
    },
  };
  attach(source);
  async function step(delta) {
    if (!ids.length) await source.load();
    if (source.message && !ids.length) return notify(source.message);
    if (ids.length > 1) go(ids[(ids.indexOf(current) + delta + ids.length) % ids.length]);
  }
  steps.firstElementChild.addEventListener('click', () => step(-1));
  steps.lastElementChild.addEventListener('click', () => step(1));
  addEventListener('keydown', (event) => {
    if (!['[', ']'].includes(event.key) || modified(event)) return;
    if (event.isComposing || event.repeat || busy(event.target)) return;
    event.preventDefault();
    step(event.key === ']' ? 1 : -1);
  });
}

/** Finds a feature by name or area and takes the map to it. */
function setupJump(button, attach) {
  const items = Array.from(document.querySelectorAll('.map .node'), ({ dataset }) => ({
    id: dataset.pop.replace('node-', ''),
    title: dataset.name,
    name: dataset.name,
    sub: dataset.sub,
    search: `${dataset.name} ${dataset.sub}`,
  })).sort((a, b) => a.title.localeCompare(b.title));
  attach({
    button,
    label: button.textContent.trim(),
    items,
    current: () => null,
    choose: ({ id }) =>
      button.closest('.canvas').dispatchEvent(new CustomEvent('goto', { detail: id })),
  });
}

if (picker?.showPopover) {
  const attach = searchableList(picker);
  const jump = document.querySelector('#map-jump');
  if (jump) setupJump(jump, attach);
  const heading = document.querySelector('h1[data-decision]');
  if (heading) setupSwitcher(heading, attach);
  for (const select of document.querySelectorAll(
    '.filters select:not([name=status]), .timeline-filters select, form[data-guard] select[name=feature], form.group select',
  )) {
    setupSelect(select, attach);
  }
}
