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
const root = document.getElementById('root');
const el = (tag, props = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
};

// Wait until the worker controls the page: from here on it answers every page load.
async function startWorker() {
  const { worker } = await (await fetch('/api/config')).json();
  if (worker === 'none' || !navigator.serviceWorker) return;
  await navigator.serviceWorker.register('/sw.js');
  if (navigator.serviceWorker.controller) return;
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
    if (r.ok) location.assign('/dashboard'); else login('Wrong user name or password');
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
  await startWorker();
  const session = await fetch('/api/session');
  if (!session.ok) {
    if (location.pathname !== '/login') history.replaceState(null, '', '/login');
    return login();
  }
  const { user } = await session.json();
  if (location.pathname === '/' || location.pathname === '/login') history.replaceState(null, '', '/dashboard');
  const order = location.pathname.match(/^\/orders\/(\d+)$/);
  const [title, api] = order ? [`Order ${order[1]}`, `/api/orders/${order[1]}`] : SCREENS[location.pathname] || ['Page not found', null];

  const signOut = el('button', { id: 'logout', type: 'button', textContent: 'Sign out' });
  signOut.onclick = async () => { await fetch('/api/logout', { method: 'POST' }); location.assign('/login'); };
  const content = el('section', {});
  root.replaceChildren(
    el('nav', {}, ...Object.entries(SCREENS).map(([href, [name]]) => el('a', { href, textContent: name }))),
    el('main', {}, el('header', {}, el('h1', { textContent: title }), el('span', { textContent: `Signed in as ${user}` }), signOut), content),
  );
  if (!api) return;
  const r = await fetch(api);
  content.replaceChildren(r.ok ? table(await r.json()) : el('p', { className: 'error', textContent: `Error ${r.status}` }));
}
main();
