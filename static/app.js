// Client-side app: one shell for every URL, one screen per route, one API call per screen.
const SCREENS = {
  '/dashboard': ['Dashboard', '/api/dashboard'],
  '/orders': ['Orders', '/api/orders'],
  '/stock': ['Stock', '/api/stock'],
  '/team': ['Team', '/api/team'],
  '/deliveries': ['Deliveries', '/api/deliveries'],
  '/reports/monthly': ['Monthly report', '/api/reports/monthly'],
  '/settings/profile': ['Profile', '/api/settings/profile'],
};
// Saved views on the dashboard. The links are written the way many apps write them, with raw quotes, spaces, angle brackets
// and non-ASCII letters in the query; Chrome percent-encodes those when it loads the page. A view is found by its decoded query.
const VIEWS = [
  ['New orders', '/orders', '?filters=%7B"status"%3A%5B"new"%5D%7D', '/api/views/double-quotes'],
  ['Paid orders', '/orders', "?status='paid'", '/api/views/single-quotes'],
  ['Part 1', '/stock', '?name=Part 1', '/api/views/space'],
  ['In stock', '/stock', '?quantity=<10>', '/api/views/angle-brackets'],
  ['Zoë\'s team', '/team', '?lead=Zoë', '/api/views/non-ascii'],
];
const savedView = () => VIEWS.find(([, path, query]) => path === location.pathname
  && decodeURIComponent(query) === decodeURIComponent(location.search));
const root = document.getElementById('root');
const el = (tag, props = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
};

async function startWorker() {
  const { worker } = await (await fetch('/api/config')).json();
  if (worker !== 'none' && navigator.serviceWorker) await navigator.serviceWorker.register('/sw.js');
  return worker !== 'none' && !!navigator.serviceWorker;
}

// Sign-in leaves the login page only when the worker is in control: from then on it answers every page load.
// Other pages do not wait for it, because a hard reload is never controlled by a worker.
async function workerInControl() {
  if (!(await startWorker()) || navigator.serviceWorker.controller) return;
  await Promise.race([
    new Promise((ok) => navigator.serviceWorker.addEventListener('controllerchange', ok, { once: true })),
    new Promise((ok) => setTimeout(ok, 5000)),
  ]);
}

function login(message = '') {
  const user = el('input', { name: 'username', type: 'text', autocomplete: 'username', placeholder: 'User name', required: true });
  const pass = el('input', { name: 'password', type: 'password', autocomplete: 'current-password', placeholder: 'Password', required: true });
  const form = el('form', { id: 'login' }, el('h1', { textContent: 'Sign in to Depot' }), user, pass,
    el('button', { type: 'submit', textContent: 'Sign in' }), el('p', { className: 'error', textContent: message }));
  form.onsubmit = async (e) => {
    e.preventDefault();
    const r = await fetch('/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: user.value, password: pass.value }),
    });
    if (!r.ok) return login('Wrong user name or password');
    await workerInControl();
    location.assign('/dashboard');
  };
  root.replaceChildren(form);
}

function table(data) {
  const rows = Array.isArray(data) ? data : [data];
  const keys = Object.keys(rows[0] || {});
  const cell = (row, k) => (location.pathname === '/orders' && k === 'id'
    ? el('td', {}, el('a', { href: `/orders/${row.id}`, textContent: row.id })) : el('td', { textContent: row[k] }));
  return el('table', {}, el('tr', {}, ...keys.map((k) => el('th', { textContent: k }))),
    ...rows.map((row) => el('tr', {}, ...keys.map((k) => cell(row, k)))));
}

async function main() {
  startWorker();
  const session = await fetch('/api/session');
  if (!session.ok) {
    if (location.pathname !== '/login') history.replaceState(null, '', '/login');
    return login();
  }
  const { user } = await session.json();
  if (location.pathname === '/' || location.pathname === '/login') history.replaceState(null, '', '/dashboard');
  const order = location.pathname.match(/^\/orders\/(\d+)$/);
  const view = savedView();
  const [title, api] = view ? [view[0], view[3]] : order ? [`Order ${order[1]}`, `/api/orders/${order[1]}`] : SCREENS[location.pathname] || ['Page not found', null];

  const signOut = el('button', { id: 'logout', type: 'button', textContent: 'Sign out' });
  signOut.onclick = async () => { await fetch('/api/logout', { method: 'POST' }); location.assign('/login'); };
  const content = el('section', {});
  root.replaceChildren(
    el('nav', {}, ...Object.entries(SCREENS).map(([href, [name]]) => el('a', { href, textContent: name }))),
    el('main', {}, el('header', {}, el('h1', { textContent: title }), el('span', { textContent: `Signed in as ${user}` }), signOut), content),
  );
  if (location.pathname === '/dashboard') {
    content.after(el('h2', { textContent: 'Saved views' }),
      el('ul', {}, ...VIEWS.map(([name, path, query]) => el('li', {}, el('a', { href: path + query, textContent: name })))));
  }
  if (!api) return;
  const r = await fetch(api);
  content.replaceChildren(r.ok ? table(await r.json()) : el('p', { className: 'error', textContent: `Error ${r.status}` }));
}
main();
