/* SNGH Library — frontend (no framework, hash-router SPA) */
'use strict';

// ---------------- tiny helpers ----------------
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const fmtDate = iso => {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}-${m}-${y}`;
};
const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
function memberSchoolFields(member) {
  const stored = String((member && member.class) || '').trim();
  if (!member || member.type !== 'Student') return { standard: '', division: stored };
  const match = stored.match(/^(.+?)\s*[-/]\s*(.+)$/);
  return match ? { standard: match[1].trim(), division: match[2].trim() } : { standard: stored, division: '' };
}
function memberDetails(member) {
  const school = memberSchoolFields(member);
  const parts = [member.member_no ? `ID ${member.member_no}` : ''];
  if (school.standard) parts.push(`Std ${school.standard}`);
  if (school.division) parts.push(`Class ${school.division}`);
  if (member.roll) parts.push(`Roll ${member.roll}`);
  if (member.borrowed) parts.push(`${member.borrowed} book(s) out`);
  return parts.filter(Boolean).join(' · ');
}
const plusDays = (iso, n) => {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const PASSWORD_HINT = 'At least 8 characters with an uppercase letter, a number and a symbol.';
function passwordProblem(value) {
  const password = String(value || '');
  if (password.length < 8) return 'Password must be at least 8 characters.';
  if (!/[A-Z]/.test(password)) return 'Password must include an uppercase letter.';
  if (!/[0-9]/.test(password)) return 'Password must include a number.';
  if (!/[^A-Za-z0-9\s]/.test(password)) return 'Password must include a symbol.';
  return '';
}

async function api(path, opts = {}) {
  const res = await fetch(path, { headers: opts.body instanceof ArrayBuffer ? {} : { 'Content-Type': 'application/json' }, ...opts });
  let data = null;
  try { data = await res.json(); } catch { /* non-json */ }
  if (res.status === 401 && !path.includes('/login')) {
    state.me = null;
    render();
    throw new Error('Signed out');
  }
  if (!res.ok) throw new Error((data && data.error) || 'Something went wrong.');
  return data;
}

function toast(msg, type = 'ok') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `${type === 'ok' ? ic('check') : ic('alert')}<span>${esc(msg)}</span>`;
  $('#toasts').appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; setTimeout(() => el.remove(), 350); }, 3200);
}

function modal(html, { narrow } = {}) {
  closeModal();
  const root = $('#modal-root');
  root.innerHTML = `<div class="overlay" onclick="if(event.target===this)closeModal()"><div class="modal${narrow ? ' narrow' : ''}">${html}</div></div>`;
  const first = root.querySelector('input,select,textarea');
  if (first) setTimeout(() => first.focus(), 40);
}
function closeModal() { $('#modal-root').innerHTML = ''; }
window.closeModal = closeModal;

function confirmDlg(msg, okLabel = 'Delete', danger = true) {
  return new Promise(resolve => {
    modal(`
      <div class="modal-head"><h3>Please confirm</h3></div>
      <div class="modal-body"><div style="font-size:13.5px;line-height:1.55">${msg}</div></div>
      <div class="modal-foot">
        <button class="btn ghost" id="cf-no">Cancel</button>
        <button class="btn ${danger ? 'danger' : ''}" id="cf-yes">${esc(okLabel)}</button>
      </div>`, { narrow: true });
    $('#cf-no').onclick = () => { closeModal(); resolve(false); };
    $('#cf-yes').onclick = () => { closeModal(); resolve(true); };
  });
}

// ---------------- icons ----------------
function ic(name, size = 18) {
  const p = {
    dash: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    book: '<path d="M12 6c-2-1.8-4.5-2.5-8-2.5v15c3.5 0 6 .7 8 2.5 2-1.8 4.5-2.5 8-2.5v-15c-3.5 0-6 .7-8 2.5z"/><path d="M12 6v15"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.7-3.5 3.3-5.5 6.5-5.5s5.8 2 6.5 5.5"/><circle cx="17.5" cy="9.5" r="2.5"/><path d="M16.5 14.6c2.6.3 4.4 2 5 5.4"/>',
    swap: '<path d="M7 10 3 6l4-4"/><path d="M3 6h13a5 5 0 0 1 5 5v1"/><path d="m17 14 4 4-4 4"/><path d="M21 18H8a5 5 0 0 1-5-5v-1"/>',
    excel: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="m9.5 12 5 6M14.5 12l-5 6"/>',
    admin: '<circle cx="12" cy="8" r="3.5"/><path d="M5.5 20c.7-3.5 3.3-5.5 6.5-5.5s5.8 2 6.5 5.5"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
    key: '<circle cx="8" cy="15" r="4.5"/><path d="m11.2 11.8 8.3-8.3M17 6l3 3M14 9l2 2"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    check: '<path d="m4 12.5 5 5L20 6.5"/>',
    alert: '<circle cx="12" cy="12" r="9.5"/><path d="M12 7.5v5.5M12 16.5v.5"/>',
    down: '<path d="M12 3v12"/><path d="m6.5 10.5 5.5 5 5.5-5"/><path d="M4 20h16"/>',
    up: '<path d="M12 15V3.5"/><path d="m6.5 8 5.5-5 5.5 5"/><path d="M4 20h16"/>',
    edit: '<path d="M4 20h4l11-11a2.1 2.1 0 0 0-4-4L4 16z"/><path d="m13.5 7 3.5 3.5"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  }[name] || '';
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
}
const LOGO = `<svg class="logo" width="46" height="46" viewBox="0 0 64 64" style="display:block"><rect width="64" height="64" rx="14" fill="#a61e4d"/><path d="M32 18c-4-3-9-4-14-4v30c5 0 10 1 14 4 4-3 9-4 14-4V14c-5 0-10 1-14 4z" fill="none" stroke="#fff" stroke-width="4" stroke-linejoin="round"/><path d="M32 18v30" stroke="#fff" stroke-width="4"/></svg>`;

// ---------------- state ----------------
const state = {
  me: null,
  meta: { categories: [], classes: [] },
  books: { q: '', status: '', category: '', page: 1, cache: new Map() },
  members: { q: '', type: '', page: 1, cache: new Map() },
  issues: { tab: 'active', q: '', page: 1 },
  circ: { book: null, issue: null, member: null },
};

// ---------------- router ----------------
const routes = {
  dashboard: { title: 'Dashboard', mobile: 'Home', gu: 'ડેશબોર્ડ', icon: 'dash' },
  books: { title: 'Books', mobile: 'Books', gu: 'પુસ્તકો', icon: 'book' },
  members: { title: 'Members', mobile: 'Members', gu: 'સભ્યો', icon: 'users' },
  circulation: { title: 'Issue / Return', mobile: 'Issue', gu: 'આપ-લે', icon: 'swap' },
  excel: { title: 'Import / Export', mobile: 'Excel', gu: 'એક્સેલ', icon: 'excel' },
  users: { title: 'Manage Users', mobile: 'Users', gu: 'વપરાશકર્તા', icon: 'admin', owner: true },
};
function curRoute() {
  const h = location.hash.replace(/^#\/?/, '');
  const [name, qs] = h.split('?');
  return { name: routes[name] ? name : 'dashboard', params: new URLSearchParams(qs || '') };
}
window.addEventListener('hashchange', render);

// ---------------- root render ----------------
async function boot() {
  try { state.me = await api('/api/me'); } catch { state.me = null; }
  render();
}

function render() {
  if (!state.me) return renderLogin();
  const { name, params } = curRoute();
  const r = routes[name];
  if (r.owner && !state.me.is_owner) { location.hash = '#/dashboard'; return; }
  $('#app').innerHTML = `
    <div class="shell">
      <aside class="sidebar">
        <div class="side-head">${LOGO.replace('width="46" height="46"', 'width="36" height="36"')}
          <div class="t">SNGH Library<small>Smt. Sarojini Naidu Girls High School</small></div>
        </div>
        <nav class="nav">
          ${Object.entries(routes).filter(([, v]) => !v.owner || state.me.is_owner).map(([k, v]) => `
            <a href="#/${k}" data-mobile="${v.mobile}" class="${k === name ? 'active' : ''}">${ic(v.icon)}<span>${v.title}<small class="gu">${v.gu}</small></span></a>`).join('')}
        </nav>
        <div class="side-user">
          <div class="avatar">${esc((state.me.name || '?')[0].toUpperCase())}</div>
          <div class="who"><b>${esc(state.me.name)}</b><span>${esc(state.me.level || state.me.role)}</span></div>
          <button class="icon-btn" title="Change password" onclick="App.pwModal()">${ic('key', 16)}</button>
          <button class="icon-btn" title="Sign out" onclick="App.logout()">${ic('logout', 16)}</button>
        </div>
      </aside>
      <main class="main" id="page"></main>
    </div>`;
  pages[name](params);
}

// ---------------- login ----------------
function renderLogin() {
  $('#app').innerHTML = `
    <div class="login-wrap">
      <div class="login-card">
        ${LOGO}
        <div class="login-title">SNGH Library
          <span class="gu">શ્રીમતી સરોજિની નાયડુ ગર્લ્સ હાઈસ્કૂલ, રાજકોટ</span>
        </div>
        <div class="login-sub">Library Management · પુસ્તકાલય વ્યવસ્થાપન</div>
        <form id="login-form">
          <label class="fld">Username / Email<input type="text" id="lg-user" autocomplete="username" autocapitalize="none" required></label>
          <label class="fld">Password<input type="password" id="lg-pass" autocomplete="current-password" required></label>
          <button class="btn big" style="justify-content:center" type="submit">Sign in</button>
          <button class="btn ghost big" style="justify-content:center" type="button" onclick="App.requestAccessModal()">Request access</button>
        </form>
        <div class="login-foot">2 – Ambaji Kadva Plot, Krushna Nagar Main Road, Rajkot – 360 004<br>Ph: 0281-2377462</div>
      </div>
    </div>`;
  $('#login-form').onsubmit = async e => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    try {
      const r = await api('/api/login', { method: 'POST', body: JSON.stringify({ username: $('#lg-user').value, password: $('#lg-pass').value }) });
      state.me = r.user;
      location.hash = '#/dashboard';
      render();
    } catch (err) {
      toast(err.message, 'err');
      btn.disabled = false;
    }
  };
}

// ---------------- pages ----------------
const pages = {};

// ----- dashboard -----
pages.dashboard = async () => {
  $('#page').innerHTML = `<div class="loading">Loading…</div>`;
  let d;
  try { d = await api('/api/stats'); } catch (e) { return; }
  const c = d.counts;
  const evRow = e => {
    const title = e.title_gu || e.title_en;
    const isIssue = e.ev === 'issue';
    return `<li>
      <div class="dot ${isIssue ? 'tint-amber' : 'tint-green'}">${ic(isIssue ? 'up' : 'down', 14)}</div>
      <div class="tx">${isIssue ? 'Issued' : 'Returned'} <b class="gu">${esc(title)}</b> <span class="muted">(#${esc(e.acc_no)})</span> ${isIssue ? 'to' : 'from'} <b>${esc(e.member_name)}</b></div>
      <div class="d">${fmtDate(e.d)}</div>
    </li>`;
  };
  $('#page').innerHTML = `
    <div class="page-head"><h1>Dashboard <small class="gu">ડેશબોર્ડ</small></h1></div>
    <div class="stat-grid">
      <div class="card stat"><div class="ic tint-brand">${ic('book')}</div><div><div class="n">${c.books}</div><div class="l">Total Books · કુલ પુસ્તકો</div></div></div>
      <div class="card stat"><div class="ic tint-green">${ic('check')}</div><div><div class="n">${c.available}</div><div class="l">Available · ઉપલબ્ધ</div></div></div>
      <div class="card stat"><div class="ic tint-amber">${ic('up')}</div><div><div class="n">${c.issued}</div><div class="l">Issued · આપેલ</div></div></div>
      <div class="card stat"><div class="ic tint-red">${ic('alert')}</div><div><div class="n">${c.overdue}</div><div class="l">Overdue · મુદત વીતી</div></div></div>
      <div class="card stat"><div class="ic tint-gray">${ic('users')}</div><div><div class="n">${c.members}</div><div class="l">Members · સભ્યો</div></div></div>
    </div>
    <div class="two-col">
      <div class="card">
        <h2>Recent Activity <small class="gu">તાજેતરની પ્રવૃત્તિ</small></h2>
        ${d.recent.length ? `<ul class="feed">${d.recent.map(evRow).join('')}</ul>` : `<div class="empty">No activity yet — issue your first book from Issue / Return.</div>`}
      </div>
      <div class="card">
        <h2>Quick Actions <small class="gu">ઝડપી કાર્યો</small></h2>
        <div class="quick">
          <a class="btn ghost" href="#/circulation">${ic('swap')} Issue / Return a book</a>
          <button class="btn ghost" onclick="App.bookModal()">${ic('plus')} Add a new book</button>
          <button class="btn ghost" onclick="App.memberModal()">${ic('plus')} Add a member</button>
          <a class="btn ghost" href="#/excel">${ic('excel')} Import / Export Excel</a>
          <a class="btn ghost" href="/api/export/backup.xlsx">${ic('down')} Download full backup</a>
        </div>
      </div>
    </div>`;
};

// ----- books -----
pages.books = async params => {
  if (params.get('q') !== null) state.books.q = params.get('q');
  loadMeta();
  const st = state.books;
  $('#page').innerHTML = `
    <div class="page-head">
      <h1>Books <small class="gu">પુસ્તકો</small></h1>
      <div class="spacer"></div>
      <a class="btn ghost" href="/api/export/books.xlsx">${ic('down', 16)} Export</a>
      <button class="btn" onclick="App.bookModal()">${ic('plus', 16)} Add Book</button>
    </div>
    <div class="toolbar">
      <div class="search">${ic('search', 15)}<input type="search" id="bk-q" placeholder="Search title, author, publisher or Acc No…" value="${esc(st.q)}"></div>
      <div class="seg" id="bk-seg">
        ${[['', 'All'], ['available', 'Available'], ['issued', 'Issued'], ['lost', 'Lost'], ['damaged', 'Damaged']]
          .map(([v, l]) => `<button data-v="${v}" class="${st.status === v ? 'on' : ''}">${l}</button>`).join('')}
      </div>
      <select id="bk-cat" title="Category"><option value="">All categories</option></select>
    </div>
    <div class="card table-card" id="bk-tbl"><div class="loading">Loading…</div></div>`;

  $('#bk-q').oninput = debounce(() => { st.q = $('#bk-q').value.trim(); st.page = 1; loadBooks(); }, 300);
  $('#bk-seg').onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    st.status = b.dataset.v; st.page = 1;
    $('#bk-seg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    loadBooks();
  };
  $('#bk-cat').onchange = () => { st.category = $('#bk-cat').value; st.page = 1; loadBooks(); };
  fillCategorySelect();
  loadBooks();
};

async function fillCategorySelect() {
  await loadMeta(true);
  const sel = $('#bk-cat');
  if (!sel) return;
  const cur = state.books.category;
  sel.innerHTML = `<option value="">All categories</option>` + state.meta.categories.map(c => `<option ${c === cur ? 'selected' : ''}>${esc(c)}</option>`).join('');
}

async function loadBooks() {
  const st = state.books;
  const el = $('#bk-tbl');
  if (!el) return;
  let d;
  try {
    d = await api(`/api/books?q=${encodeURIComponent(st.q)}&status=${st.status}&category=${encodeURIComponent(st.category)}&page=${st.page}`);
  } catch (e) { el.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  st.cache = new Map(d.rows.map(r => [r.id, r]));
  const badge = r => {
    if (r.status === 'available') return `<span class="badge b-green">Available</span>`;
    if (r.status === 'lost') return `<span class="badge b-gray">Lost</span>`;
    if (r.status === 'damaged') return `<span class="badge b-gray">Damaged</span>`;
    const od = r.issue_due && r.issue_due < d.today;
    return `<span class="badge ${od ? 'b-red' : 'b-amber'}">${od ? 'Overdue' : 'Issued'}</span>`;
  };
  el.innerHTML = `
    <div class="table-wrap"><table>
      <thead><tr>
        <th>Acc No</th><th>Title · પુસ્તકનું નામ</th><th>Author · લેખક</th><th>Publisher</th><th>Category</th>
        <th class="num">Price</th><th>Status</th><th></th>
      </tr></thead>
      <tbody>
        ${d.rows.length ? d.rows.map(r => `
        <tr>
          <td class="acc" data-label="Acc No">${esc(r.acc_no)}</td>
          <td class="bk-title" data-label="Book">
            ${r.title_gu ? `<div class="g gu">${esc(r.title_gu)}</div>` : ''}
            ${r.title_en ? `<div class="${r.title_gu ? 'e' : 'g'}">${esc(r.title_en)}</div>` : ''}
          </td>
          <td class="gu" data-label="Author">${esc(r.author) || '<span class="muted">—</span>'}</td>
          <td class="gu" data-label="Publisher">${esc(r.publisher) || '<span class="muted">—</span>'}</td>
          <td class="gu" data-label="Category">${esc(r.category) || '<span class="muted">—</span>'}</td>
          <td class="num" data-label="Price">${r.price != null ? '₹' + r.price : '<span class="muted">—</span>'}</td>
          <td data-label="Status">${badge(r)}${r.member_name ? `<div class="sub">${esc(r.member_name)} · due ${fmtDate(r.issue_due)}</div>` : ''}</td>
          <td class="row-actions" data-label="Actions">
            ${r.status === 'available' ? `<button class="link-btn" onclick="App.gotoIssue('${esc(r.acc_no)}')">Issue</button>` : ''}
            ${r.status === 'issued' ? `<button class="link-btn" onclick="App.quickReturn(${r.issue_id}, '${esc(r.acc_no)}')">Return</button>` : ''}
            <button class="link-btn mut" onclick="App.bookModal(${r.id})">Edit</button>
            ${state.me.role === 'admin' ? `<button class="link-btn red" onclick="App.delBook(${r.id})">Delete</button>` : ''}
          </td>
        </tr>`).join('') : `<tr><td colspan="8"><div class="empty">No books found. Add one, or import from Excel.</div></td></tr>`}
      </tbody>
    </table></div>
    ${tableFoot(d, 'App.bkPage')}`;
}

function tableFoot(d, pageFn) {
  const pages = Math.max(1, Math.ceil(d.total / d.size));
  const from = d.total === 0 ? 0 : (d.page - 1) * d.size + 1;
  const to = Math.min(d.total, d.page * d.size);
  return `
    <div class="table-foot">
      <div class="info">Showing ${from}–${to} of ${d.total}</div>
      <div class="pg">
        <button ${d.page <= 1 ? 'disabled' : ''} onclick="${pageFn}(1)">«</button>
        <button ${d.page <= 1 ? 'disabled' : ''} onclick="${pageFn}(${d.page - 1})">‹ Prev</button>
        <button disabled>${d.page} / ${pages}</button>
        <button ${d.page >= pages ? 'disabled' : ''} onclick="${pageFn}(${d.page + 1})">Next ›</button>
        <button ${d.page >= pages ? 'disabled' : ''} onclick="${pageFn}(${pages})">»</button>
      </div>
    </div>`;
}

// ----- members -----
pages.members = async () => {
  const st = state.members;
  $('#page').innerHTML = `
    <div class="page-head">
      <h1>Members <small class="gu">સભ્યો</small></h1>
      <div class="spacer"></div>
      <a class="btn ghost" href="/api/export/members.xlsx">${ic('down', 16)} Export</a>
      <button class="btn" onclick="App.memberModal()">${ic('plus', 16)} Add Member</button>
    </div>
    <div class="toolbar">
      <div class="search">${ic('search', 15)}<input type="search" id="mb-q" placeholder="Search name, ID, roll, standard or class…" value="${esc(st.q)}"></div>
      <div class="seg" id="mb-seg">
        ${[['', 'All'], ['Student', 'Students'], ['Teacher', 'Teachers'], ['Staff', 'Staff']]
          .map(([v, l]) => `<button data-v="${v}" class="${st.type === v ? 'on' : ''}">${l}</button>`).join('')}
      </div>
    </div>
    <div class="card table-card" id="mb-tbl"><div class="loading">Loading…</div></div>`;
  $('#mb-q').oninput = debounce(() => { st.q = $('#mb-q').value.trim(); st.page = 1; loadMembers(); }, 300);
  $('#mb-seg').onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    st.type = b.dataset.v; st.page = 1;
    $('#mb-seg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    loadMembers();
  };
  loadMembers();
};

async function loadMembers() {
  const st = state.members;
  const el = $('#mb-tbl');
  if (!el) return;
  let d;
  try {
    d = await api(`/api/members?q=${encodeURIComponent(st.q)}&type=${st.type}&page=${st.page}`);
  } catch (e) { el.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  st.cache = new Map(d.rows.map(r => [r.id, r]));
  el.innerHTML = `
    <div class="table-wrap"><table>
      <thead><tr>
        <th>Member ID</th><th>Name · નામ</th><th>Type</th><th>Std</th><th>Class</th><th>Roll</th><th>Phone</th><th class="num">Borrowed</th><th>Status</th><th></th>
      </tr></thead>
      <tbody>
        ${d.rows.length ? d.rows.map(r => `
        <tr>
          <td class="acc" data-label="Member ID">${esc(r.member_no)}</td>
          <td class="gu" data-label="Name" style="font-weight:600">${esc(r.name)}</td>
          <td data-label="Type">${esc(r.type)}</td>
          <td data-label="Standard">${esc(memberSchoolFields(r).standard) || '<span class="muted">—</span>'}</td>
          <td data-label="Class">${esc(memberSchoolFields(r).division) || '<span class="muted">—</span>'}</td>
          <td data-label="Roll">${esc(r.roll) || '<span class="muted">—</span>'}</td>
          <td data-label="Phone">${esc(r.phone) || '<span class="muted">—</span>'}</td>
          <td class="num" data-label="Borrowed">${r.borrowed ? `<b>${r.borrowed}</b>` : '0'}</td>
          <td data-label="Status">${r.active ? '<span class="badge b-green">Active</span>' : '<span class="badge b-gray">Inactive</span>'}</td>
          <td class="row-actions" data-label="Actions">
            ${r.borrowed ? `<button class="link-btn" onclick="App.memberBooks(${r.id})">Books</button>` : ''}
            <button class="link-btn mut" onclick="App.memberModal(${r.id})">Edit</button>
            ${state.me.role === 'admin' ? `<button class="link-btn red" onclick="App.delMember(${r.id})">Delete</button>` : ''}
          </td>
        </tr>`).join('') : `<tr><td colspan="10"><div class="empty">No members found. Add one, or import from Excel.</div></td></tr>`}
      </tbody>
    </table></div>
    ${tableFoot(d, 'App.mbPage')}`;
}

// ----- circulation -----
pages.circulation = async params => {
  state.circ = { book: null, issue: null, member: null };
  $('#page').innerHTML = `
    <div class="page-head"><h1>Issue / Return <small class="gu">પુસ્તક આપ-લે</small></h1></div>
    <div class="circ-grid">
      <div class="card circ-card">
        <h2>Issue a Book <small class="gu" style="font-weight:600;color:var(--muted)">પુસ્તક આપો</small></h2>
        <div class="hint">Find the Acc No, then search and select the student from a suggestion.</div>
        <div class="circ-form">
          <div class="inline">
            <input type="text" id="is-acc" placeholder="Acc No · પુસ્તક ક્રમાંક" autocomplete="off">
            <button class="btn ghost" id="is-find">Find</button>
          </div>
          <div id="is-book"></div>
          <div class="member-pick-row">
            <div class="ac-wrap">
              <input type="text" id="is-member" placeholder="Search student name, ID, roll or class…" autocomplete="off">
              <div class="ac-list" id="is-ac" style="display:none"></div>
            </div>
            <button class="btn ghost" id="is-add-member" type="button">${ic('plus', 16)} Add Student</button>
          </div>
          <div class="member-select-help">Click a suggestion or press Enter to select it.</div>
          <div id="is-member-picked"></div>
          <label class="fld">Due date · પરત તારીખ<input type="date" id="is-due" value="${plusDays(todayLocal(), 14)}"></label>
          <button class="btn big" id="is-go" disabled>${ic('up', 16)} Issue Book</button>
        </div>
      </div>
      <div class="card circ-card">
        <h2>Return a Book <small class="gu" style="font-weight:600;color:var(--muted)">પુસ્તક પરત</small></h2>
        <div class="hint">Enter the Acc No of the book being returned.</div>
        <div class="circ-form">
          <div class="inline">
            <input type="text" id="rt-acc" placeholder="Acc No · પુસ્તક ક્રમાંક" autocomplete="off">
            <button class="btn ghost" id="rt-find">Find</button>
          </div>
          <div id="rt-book"></div>
          <button class="btn big" id="rt-go" disabled>${ic('down', 16)} Return Book</button>
        </div>
      </div>
    </div>
    <div class="toolbar">
      <div class="seg" id="ci-seg">
        ${[['active', 'Issued Now'], ['overdue', 'Overdue'], ['returned', 'History']]
          .map(([v, l]) => `<button data-v="${v}" class="${state.issues.tab === v ? 'on' : ''}">${l}</button>`).join('')}
      </div>
      <div class="search">${ic('search', 15)}<input type="search" id="ci-q" placeholder="Search member or book…" value="${esc(state.issues.q)}"></div>
      <div class="spacer"></div>
      <a class="btn ghost" href="/api/export/issues.xlsx">${ic('down', 16)} Export history</a>
    </div>
    <div class="card table-card" id="ci-tbl"><div class="loading">Loading…</div></div>`;

  // issue card wiring
  const doFind = () => lookupIssueBook($('#is-acc').value);
  $('#is-find').onclick = doFind;
  $('#is-acc').onkeydown = e => { if (e.key === 'Enter') doFind(); };
  $('#is-acc').oninput = () => { state.circ.book = null; $('#is-book').innerHTML = ''; updateIssueBtn(); };
  const doRt = () => lookupReturnBook($('#rt-acc').value);
  $('#rt-find').onclick = doRt;
  $('#rt-acc').onkeydown = e => { if (e.key === 'Enter') doRt(); };
  $('#rt-acc').oninput = () => { state.circ.issue = null; $('#rt-book').innerHTML = ''; $('#rt-go').disabled = true; };
  $('#is-go').onclick = submitIssue;
  $('#rt-go').onclick = submitReturn;
  wireMemberAC();
  $('#is-add-member').onclick = () => App.memberModal(null, member => selectIssueMember(member));

  $('#ci-seg').onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    state.issues.tab = b.dataset.v; state.issues.page = 1;
    $('#ci-seg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    loadIssues();
  };
  $('#ci-q').oninput = debounce(() => { state.issues.q = $('#ci-q').value.trim(); state.issues.page = 1; loadIssues(); }, 300);
  loadIssues();

  const acc = params.get('acc');
  if (acc) { $('#is-acc').value = acc; doFind(); }
}

async function lookupIssueBook(accRaw) {
  const acc = accRaw.trim();
  const box = $('#is-book');
  if (!acc) { box.innerHTML = ''; return; }
  try {
    const d = await api(`/api/lookup/book/${encodeURIComponent(acc)}`);
    if (d.issue) {
      state.circ.book = null;
      box.innerHTML = `<div class="preview warn">${bookLine(d.book)}<br>Already issued to <b>${esc(d.issue.member_name)}</b> (${esc(d.issue.mno)}) — due ${fmtDate(d.issue.due_date)}. Return it first.</div>`;
    } else if (d.book.status === 'lost' || d.book.status === 'damaged') {
      state.circ.book = null;
      box.innerHTML = `<div class="preview warn">${bookLine(d.book)}<br>This book is marked <b>${d.book.status}</b>. Edit the book to make it available.</div>`;
    } else {
      state.circ.book = d.book;
      box.innerHTML = `<div class="preview ok">${bookLine(d.book)}</div>`;
    }
  } catch (e) {
    state.circ.book = null;
    box.innerHTML = `<div class="preview err">${esc(e.message)}</div>`;
  }
  updateIssueBtn();
}
function bookLine(b) {
  const t = [b.title_gu, b.title_en].filter(Boolean).join(' · ');
  return `<b class="gu">${esc(t)}</b> <span class="muted">#${esc(b.acc_no)}${b.author ? ' · ' + esc(b.author) : ''}</span>`;
}
function selectIssueMember(member) {
  if (!member || !$('#is-member')) return;
  state.circ.member = member;
  $('#is-member').value = member.name;
  $('#is-ac').style.display = 'none';
  $('#is-member-picked').innerHTML = `<div class="preview ok member-picked"><b class="gu">${esc(member.name)}</b><span>${esc(memberDetails(member))}</span></div>`;
  updateIssueBtn();
}
function updateIssueBtn() {
  const button = $('#is-go');
  if (!button) return;
  button.disabled = !(state.circ.book && state.circ.member);
  button.title = !state.circ.book ? 'Find an available book first.' : !state.circ.member ? 'Select a student from the suggestions.' : '';
}

function wireMemberAC() {
  const inp = $('#is-member');
  const list = $('#is-ac');
  let items = [];
  let sel = -1;
  const hide = () => { list.style.display = 'none'; sel = -1; };
  const show = () => { list.style.display = items.length ? 'block' : 'none'; };
  const pick = it => {
    selectIssueMember(it);
    hide();
  };
  const load = debounce(async () => {
    const q = inp.value.trim();
    if (state.circ.member) { hide(); return; }
    try {
      const d = await api(`/api/members?q=${encodeURIComponent(q)}&active=1&size=8`);
      items = d.rows;
      sel = items.length ? 0 : -1;
      list.innerHTML = items.length
        ? items.map((r, i) => `<div data-i="${i}" class="${i === 0 ? 'sel' : ''}"><b class="gu">${esc(r.name)}</b><span class="m">${esc(memberDetails(r))} · ${esc(r.type)}</span></div>`).join('')
        : '';
      show();
    } catch { hide(); }
  }, 220);
  inp.onfocus = () => { if (!state.circ.member) load(); };
  inp.oninput = () => {
    state.circ.member = null;
    $('#is-member-picked').innerHTML = '';
    updateIssueBtn();
    load();
  };
  inp.onkeydown = e => {
    if (list.style.display === 'none') return;
    if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); }
    else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); if (items[sel >= 0 ? sel : 0]) pick(items[sel >= 0 ? sel : 0]); return; }
    else if (e.key === 'Escape') { hide(); return; }
    else return;
    e.preventDefault();
    [...list.children].forEach((c, i) => c.classList.toggle('sel', i === sel));
  };
  list.onclick = e => {
    const div = e.target.closest('div[data-i]');
    if (div) pick(items[+div.dataset.i]);
  };
  document.addEventListener('click', e => { if (!e.target.closest('.ac-wrap')) hide(); });
}

async function submitIssue() {
  const btn = $('#is-go');
  btn.disabled = true;
  try {
    const r = await api('/api/issues', {
      method: 'POST',
      body: JSON.stringify({ acc_no: state.circ.book.acc_no, member_id: state.circ.member.id, due_date: $('#is-due').value }),
    });
    toast(`Issued "${r.book.title}" to ${r.member} — due ${fmtDate(r.due)}`);
    state.circ.book = null;
    state.circ.member = null;
    $('#is-acc').value = '';
    $('#is-member').value = '';
    $('#is-book').innerHTML = '';
    $('#is-member-picked').innerHTML = '';
    $('#is-due').value = plusDays(todayLocal(), 14);
    $('#is-acc').focus();
    loadIssues();
  } catch (e) {
    toast(e.message, 'err');
  }
  updateIssueBtn();
}

async function lookupReturnBook(accRaw) {
  const acc = accRaw.trim();
  const box = $('#rt-book');
  if (!acc) { box.innerHTML = ''; return; }
  try {
    const d = await api(`/api/lookup/book/${encodeURIComponent(acc)}`);
    if (!d.issue) {
      state.circ.issue = null;
      box.innerHTML = `<div class="preview warn">${bookLine(d.book)}<br>This book is not issued right now.</div>`;
      $('#rt-go').disabled = true;
    } else {
      state.circ.issue = d.issue;
      const od = d.issue.due_date < d.today;
      box.innerHTML = `<div class="preview ${od ? 'warn' : 'ok'}">${bookLine(d.book)}<br>Issued to <b>${esc(d.issue.member_name)}</b> (${esc(d.issue.mno)}) on ${fmtDate(d.issue.issue_date)} — ${od ? `<b>overdue since ${fmtDate(d.issue.due_date)}</b>` : `due ${fmtDate(d.issue.due_date)}`}</div>`;
      $('#rt-go').disabled = false;
    }
  } catch (e) {
    state.circ.issue = null;
    box.innerHTML = `<div class="preview err">${esc(e.message)}</div>`;
    $('#rt-go').disabled = true;
  }
}

async function submitReturn() {
  const btn = $('#rt-go');
  btn.disabled = true;
  try {
    await api(`/api/issues/${state.circ.issue.id}/return`, { method: 'POST' });
    toast('Book returned. આભાર!');
    state.circ.issue = null;
    $('#rt-acc').value = '';
    $('#rt-book').innerHTML = '';
    $('#rt-acc').focus();
    loadIssues();
  } catch (e) {
    toast(e.message, 'err');
    btn.disabled = false;
  }
}

async function loadIssues() {
  const st = state.issues;
  const el = $('#ci-tbl');
  if (!el) return;
  let d;
  try {
    d = await api(`/api/issues?status=${st.tab}&q=${encodeURIComponent(st.q)}&page=${st.page}`);
  } catch (e) { el.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  const isHist = st.tab === 'returned';
  el.innerHTML = `
    <div class="table-wrap"><table>
      <thead><tr>
        <th>Acc No</th><th>Book</th><th>Member</th><th>Issue Date</th><th>Due Date</th>${isHist ? '<th>Returned</th>' : '<th>Status</th><th></th>'}
      </tr></thead>
      <tbody>
        ${d.rows.length ? d.rows.map(r => {
          const od = !r.return_date && r.due_date < d.today;
          return `
        <tr>
          <td class="acc" data-label="Acc No">${esc(r.acc_no)}</td>
          <td class="bk-title" data-label="Book">
            ${r.title_gu ? `<div class="g gu">${esc(r.title_gu)}</div>` : ''}
            ${r.title_en ? `<div class="${r.title_gu ? 'e' : 'g'}">${esc(r.title_en)}</div>` : ''}
          </td>
          <td data-label="Member"><span class="gu" style="font-weight:600">${esc(r.member_name)}</span><div class="sub">${esc(r.mno)}${r.class ? ' · ' + esc(r.class) : ''}</div></td>
          <td data-label="Issued">${fmtDate(r.issue_date)}</td>
          <td data-label="Due">${fmtDate(r.due_date)}</td>
          ${isHist
            ? `<td data-label="Returned">${fmtDate(r.return_date)}</td>`
            : `<td data-label="Status">${od ? '<span class="badge b-red">Overdue</span>' : '<span class="badge b-amber">Issued</span>'}</td>
               <td class="row-actions" data-label="Actions"><button class="link-btn" onclick="App.quickReturn(${r.id}, '${esc(r.acc_no)}')">Return</button></td>`}
        </tr>`;
        }).join('') : `<tr><td colspan="7"><div class="empty">${st.tab === 'overdue' ? 'Nothing overdue. 🎉' : st.tab === 'returned' ? 'No returns recorded yet.' : 'No books issued right now.'}</div></td></tr>`}
      </tbody>
    </table></div>
    ${tableFoot(d, 'App.ciPage')}`;
}

// ----- excel -----
pages.excel = () => {
  $('#page').innerHTML = `
    <div class="page-head"><h1>Import / Export <small class="gu">એક્સેલ આયાત-નિકાસ</small></h1></div>
    <div class="ie-grid">
      <div class="card ie-card">
        <h2>Import from Excel <small class="gu" style="font-weight:600;color:var(--muted)">આયાત</small></h2>
        <div class="hint">Update the system from an Excel file — rows are matched by <b>Acc No</b> (books) or <b>Member ID</b> (members): existing rows are updated, new rows are added. Blank cells keep the current value, so partial files are safe.</div>
        <div class="toolbar" style="margin-bottom:12px">
          <div class="seg" id="im-seg">
            <button data-v="books" class="on">Books</button>
            <button data-v="members">Members</button>
            <button data-v="issues">Issued Books</button>
          </div>
        </div>
        <div class="drop" id="drop">
          <b>Choose an .xlsx file</b> or drag &amp; drop it here<br>
          <span class="gu">ફાઈલ પસંદ કરો અથવા અહીં ખેંચીને મૂકો</span>
        </div>
        <input type="file" id="im-file" accept=".xlsx" style="display:none">
        <div id="im-result"></div>
        <div class="tpl-links">
          Blank templates with instructions:
          <a href="/api/templates/books.xlsx">Books</a> ·
          <a href="/api/templates/members.xlsx">Members</a> ·
          <a href="/api/templates/issues.xlsx">Issued Books</a><br>
          Tip: the easiest way — export current data, edit it in Excel, then import the same file back.
        </div>
      </div>
      <div class="card ie-card">
        <h2>Export to Excel <small class="gu" style="font-weight:600;color:var(--muted)">નિકાસ</small></h2>
        <div class="hint">Download the current data as styled Excel files. Files are named with today's date.</div>
        <div class="exp-row"><div class="tx"><b>Books · પુસ્તકો</b><span>Full catalogue with current status &amp; who holds each book</span></div><a class="btn ghost small" href="/api/export/books.xlsx">${ic('down', 15)} Download</a></div>
        <div class="exp-row"><div class="tx"><b>Members · સભ્યો</b><span>All students, teachers and staff</span></div><a class="btn ghost small" href="/api/export/members.xlsx">${ic('down', 15)} Download</a></div>
        <div class="exp-row"><div class="tx"><b>Issue history · આપ-લે</b><span>Every issue &amp; return ever recorded</span></div><a class="btn ghost small" href="/api/export/issues.xlsx">${ic('down', 15)} Download</a></div>
        <div class="exp-row"><div class="tx"><b>Full backup</b><span>One file with Books + Members + Issues — keep a copy safely</span></div><a class="btn small" href="/api/export/backup.xlsx">${ic('down', 15)} Download</a></div>
      </div>
    </div>`;

  let kind = 'books';
  $('#im-seg').onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    kind = b.dataset.v;
    $('#im-seg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
  };
  const drop = $('#drop');
  const file = $('#im-file');
  drop.onclick = () => file.click();
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = e => {
    e.preventDefault();
    drop.classList.remove('over');
    if (e.dataTransfer.files[0]) doImport(kind, e.dataTransfer.files[0]);
  };
  file.onchange = () => { if (file.files[0]) doImport(kind, file.files[0]); file.value = ''; };
};

async function doImport(kind, f) {
  const out = $('#im-result');
  out.innerHTML = `<div class="imp-result ok">Importing <b>${esc(f.name)}</b>…</div>`;
  try {
    const buf = await f.arrayBuffer();
    const res = await fetch(`/api/import/${kind}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: buf });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || 'Import failed.');
    out.innerHTML = `
      <div class="imp-result ok">
        <b>Import complete.</b> Added: <b>${d.added}</b> · Updated: <b>${d.updated}</b> · Skipped: <b>${d.skipped}</b>
        ${d.errors && d.errors.length ? `<ul>${d.errors.map(e => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
      </div>`;
    toast(`Imported: ${d.added} added, ${d.updated} updated`);
  } catch (e) {
    out.innerHTML = `<div class="imp-result err"><b>Import failed.</b> ${esc(e.message)}</div>`;
  }
}

// ----- users -----
pages.users = async () => {
  $('#page').innerHTML = `
    <div class="page-head">
      <h1>Manage Users <small class="gu">વપરાશકર્તા</small></h1>
      <div class="spacer"></div>
      <button class="btn" onclick="App.userModal()">${ic('plus', 16)} Add User</button>
    </div>
    <div class="pill-note"><b>Owner</b> is a separate school account that controls access and user roles. <b>Teacher Admins</b> can manage all library records but cannot approve sign-in requests. <b>Staff</b> can manage books, members and issue/return. New public requests are always approved as Staff.</div>
    <div class="section-label">Pending access requests</div>
    <div class="card table-card requests-card" id="rq-tbl"><div class="loading">Loading…</div></div>
    <div class="section-label users-label">Current users</div>
    <div class="card table-card" id="us-tbl"><div class="loading">Loading…</div></div>`;
  loadUsers();
};

async function loadUsers() {
  const el = $('#us-tbl');
  const requestEl = $('#rq-tbl');
  let d, pending;
  try {
    [d, pending] = await Promise.all([api('/api/users'), api('/api/access-requests')]);
  } catch (e) {
    el.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
    requestEl.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
    return;
  }
  state.usersCache = new Map(d.rows.map(r => [r.id, r]));
  state.accessCache = new Map(pending.rows.map(r => [r.id, r]));
  requestEl.innerHTML = pending.rows.length ? `
    <div class="table-wrap"><table>
      <thead><tr><th>Username / Email</th><th>Name</th><th>Requested</th><th></th></tr></thead>
      <tbody>${pending.rows.map(r => `
        <tr>
          <td data-label="Username / Email" style="font-weight:600">${esc(r.username)}</td>
          <td data-label="Name">${esc(r.name)}</td>
          <td class="sub" data-label="Requested">${fmtDate(r.requested_at.slice(0, 10))}</td>
          <td class="row-actions request-actions" data-label="Actions">
            <button class="link-btn" onclick="App.approveAccess(${r.id})">Approve as Staff</button>
            <button class="link-btn red" onclick="App.rejectAccess(${r.id})">Reject</button>
          </td>
        </tr>`).join('')}
      </tbody>
    </table></div>` : '<div class="empty">No pending access requests.</div>';
  el.innerHTML = `
    <div class="table-wrap"><table>
      <thead><tr><th>Username / Email</th><th>Name</th><th>Role</th><th>Created</th><th></th></tr></thead>
      <tbody>${d.rows.map(r => `
        <tr>
          <td data-label="Username / Email" style="font-weight:600">${esc(r.username)}</td>
          <td data-label="Name">${esc(r.name)}</td>
          <td data-label="Role">${r.is_owner ? '<span class="badge b-owner">Owner</span>' : r.role === 'admin' ? '<span class="badge b-red">Admin</span>' : '<span class="badge b-gray">Staff</span>'}</td>
          <td class="sub" data-label="Created">${fmtDate(r.created_at.slice(0, 10))}</td>
          <td class="row-actions" data-label="Actions">
            ${r.is_owner ? '<span class="sub">Protected</span>' : `<button class="link-btn mut" onclick="App.userModal(${r.id})">Edit</button><button class="link-btn red" onclick="App.delUser(${r.id})">Delete</button>`}
          </td>
        </tr>`).join('')}
      </tbody>
    </table></div>`;
}

// ---------------- meta ----------------
let metaLoaded = false;
async function loadMeta(force) {
  if (metaLoaded && !force) return;
  try {
    state.meta = await api('/api/meta');
    metaLoaded = true;
  } catch { /* ignore */ }
}

// ---------------- modals & actions (App.*) ----------------
const App = {};
window.App = App;

App.requestAccessModal = () => {
  modal(`
    <div class="modal-head"><h3>Request access</h3></div>
    <form id="access-form">
      <div class="modal-body">
        <div class="access-intro">Create a sign-in request for the school library. Your account will work only after the Owner approves it.</div>
        <label class="fld">Full name<input type="text" id="rq-name" maxlength="80" autocomplete="name" required></label>
        <label class="fld">Username / Email<input type="text" id="rq-user" maxlength="80" autocomplete="username" autocapitalize="none" required></label>
        <label class="fld">Password<input type="password" id="rq-pass" maxlength="128" autocomplete="new-password" required></label>
        <label class="fld">Confirm password<input type="password" id="rq-confirm" maxlength="128" autocomplete="new-password" required></label>
        <div class="password-rules">${esc(PASSWORD_HINT)}</div>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn ghost" onclick="closeModal()">Cancel</button>
        <button type="submit" class="btn">Send request</button>
      </div>
    </form>`, { narrow: true });
  $('#access-form').onsubmit = async e => {
    e.preventDefault();
    const password = $('#rq-pass').value;
    const confirmPassword = $('#rq-confirm').value;
    const problem = passwordProblem(password);
    if (problem) return toast(problem, 'err');
    if (password !== confirmPassword) return toast('Passwords do not match.', 'err');
    const button = e.target.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const result = await api('/api/access-requests', {
        method: 'POST',
        body: JSON.stringify({
          name: $('#rq-name').value,
          username: $('#rq-user').value,
          password,
          confirmPassword,
        }),
      });
      const requestedUsername = $('#rq-user').value.trim().toLowerCase();
      closeModal();
      if ($('#lg-user')) $('#lg-user').value = requestedUsername;
      toast(result.message || 'Access request sent for Owner approval.');
    } catch (err) {
      toast(err.message, 'err');
      button.disabled = false;
    }
  };
};

App.logout = async () => {
  try { await api('/api/logout', { method: 'POST' }); } catch { }
  state.me = null;
  location.hash = '';
  render();
};

App.pwModal = () => {
  modal(`
    <div class="modal-head"><h3>Change my password</h3></div>
    <form id="pw-form">
      <div class="modal-body">
        <label class="fld">Current password<input type="password" id="pw-cur" required autocomplete="current-password"></label>
        <label class="fld">New password<input type="password" id="pw-new" maxlength="128" required autocomplete="new-password"></label>
        <label class="fld">Confirm new password<input type="password" id="pw-confirm" maxlength="128" required autocomplete="new-password"></label>
        <div class="password-rules">${esc(PASSWORD_HINT)}</div>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn ghost" onclick="closeModal()">Cancel</button>
        <button type="submit" class="btn">Save</button>
      </div>
    </form>`, { narrow: true });
  $('#pw-form').onsubmit = async e => {
    e.preventDefault();
    const next = $('#pw-new').value;
    const confirm = $('#pw-confirm').value;
    const problem = passwordProblem(next);
    if (problem) return toast(problem, 'err');
    if (next !== confirm) return toast('New passwords do not match.', 'err');
    try {
      await api('/api/me/password', { method: 'POST', body: JSON.stringify({ current: $('#pw-cur').value, next, confirm }) });
      closeModal();
      toast('Password changed.');
    } catch (err) { toast(err.message, 'err'); }
  };
};

// ----- book modal -----
App.bookModal = async id => {
  await loadMeta();
  const b = id ? state.books.cache.get(id) : null;
  let nextAcc = '';
  if (!b) {
    try { nextAcc = (await api('/api/books/next-acc')).next; } catch { }
  }
  const v = k => esc(b ? b[k] ?? '' : '');
  modal(`
    <div class="modal-head"><h3>${b ? `Edit Book — #${esc(b.acc_no)}` : 'Add Book'} <small class="gu muted" style="font-weight:600">${b ? '' : 'નવું પુસ્તક'}</small></h3></div>
    <form id="bk-form">
      <div class="modal-body">
        <div class="grid-3">
          <label class="fld">Acc No · ક્રમાંક<input type="text" id="bf-acc" value="${b ? v('acc_no') : esc(nextAcc)}" required></label>
          <label class="fld">Category · વિભાગ<input type="text" id="bf-cat" list="cat-list" value="${v('category')}" placeholder="e.g. વાર્તા / Science"><datalist id="cat-list">${state.meta.categories.map(c => `<option value="${esc(c)}">`).join('')}</datalist></label>
          <label class="fld">Status
            <select id="bf-status" ${b && b.status === 'issued' ? 'disabled title="Issued — return the book to change status"' : ''}>
              ${['available', 'lost', 'damaged'].map(x => `<option value="${x}" ${b && b.status === x ? 'selected' : ''}>${x[0].toUpperCase() + x.slice(1)}</option>`).join('')}
              ${b && b.status === 'issued' ? '<option value="issued" selected>Issued</option>' : ''}
            </select>
          </label>
        </div>
        <label class="fld">Title (Gujarati) · પુસ્તકનું નામ <span class="gu-hint">— ગુજરાતી</span><input type="text" id="bf-tgu" class="gu" style="font-size:15px" lang="gu" value="${v('title_gu')}" placeholder="દા.ત. ગુજરાતનો સાંસ્કૃતિક વારસો"></label>
        <label class="fld">Title (English)<input type="text" id="bf-ten" value="${v('title_en')}" placeholder="e.g. Cultural Heritage of Gujarat"></label>
        <div class="grid-2">
          <label class="fld">Author · લેખક<input type="text" id="bf-author" class="gu" value="${v('author')}"></label>
          <label class="fld">Publisher · પ્રકાશક<input type="text" id="bf-pub" class="gu" value="${v('publisher')}"></label>
        </div>
        <div class="grid-2">
          <label class="fld">Price (₹) · કિંમત<input type="text" id="bf-price" inputmode="decimal" value="${b && b.price != null ? esc(b.price) : ''}"></label>
          <label class="fld">Year · વર્ષ<input type="text" id="bf-year" inputmode="numeric" value="${b && b.year != null ? esc(b.year) : ''}"></label>
        </div>
        <label class="fld">Remarks · નોંધ<input type="text" id="bf-remarks" value="${v('remarks')}"></label>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn ghost" onclick="closeModal()">Cancel</button>
        ${b ? '' : `<button type="submit" class="btn ghost" data-next="1">Save &amp; Add Next</button>`}
        <button type="submit" class="btn">${b ? 'Save Changes' : 'Save Book'}</button>
      </div>
    </form>`);
  $('#bk-form').onsubmit = async e => {
    e.preventDefault();
    const addNext = e.submitter && e.submitter.dataset.next;
    const payload = {
      acc_no: $('#bf-acc').value, title_gu: $('#bf-tgu').value, title_en: $('#bf-ten').value,
      author: $('#bf-author').value, publisher: $('#bf-pub').value, category: $('#bf-cat').value,
      price: $('#bf-price').value, year: $('#bf-year').value, remarks: $('#bf-remarks').value,
      status: $('#bf-status').value,
    };
    try {
      if (b) {
        await api(`/api/books/${b.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        toast('Book updated.');
      } else {
        await api('/api/books', { method: 'POST', body: JSON.stringify(payload) });
        toast(`Book #${payload.acc_no.trim()} added.`);
      }
      metaLoaded = false;
      if (addNext) {
        const nxt = (await api('/api/books/next-acc')).next;
        ['#bf-tgu', '#bf-ten', '#bf-author', '#bf-price', '#bf-year', '#bf-remarks'].forEach(sel => { $(sel).value = ''; });
        $('#bf-acc').value = nxt;
        $('#bf-tgu').focus();
      } else {
        closeModal();
      }
      if (curRoute().name === 'books') loadBooks();
    } catch (err) { toast(err.message, 'err'); }
  };
};

App.delBook = async id => {
  const b = state.books.cache.get(id);
  if (!b) return;
  const t = esc(b.title_gu || b.title_en);
  if (!await confirmDlg(`Delete book <b>#${esc(b.acc_no)} — <span class="gu">${t}</span></b>?<br><span class="muted">Its issue history will also be removed. This cannot be undone.</span>`)) return;
  try {
    await api(`/api/books/${id}`, { method: 'DELETE' });
    toast('Book deleted.');
    loadBooks();
  } catch (e) { toast(e.message, 'err'); }
};

App.gotoIssue = acc => { location.hash = `#/circulation?acc=${encodeURIComponent(acc)}`; };

App.quickReturn = async (issueId, acc) => {
  if (!await confirmDlg(`Return book <b>#${esc(acc)}</b> now?`, 'Return')) return;
  try {
    await api(`/api/issues/${issueId}/return`, { method: 'POST' });
    toast(`Book #${acc} returned.`);
    const r = curRoute().name;
    if (r === 'books') loadBooks();
    if (r === 'circulation') loadIssues();
  } catch (e) { toast(e.message, 'err'); }
};

// ----- member modal -----
App.memberModal = (id, onSaved) => {
  const m = id ? state.members.cache.get(id) : null;
  const v = k => esc(m ? m[k] ?? '' : '');
  const school = memberSchoolFields(m);
  modal(`
    <div class="modal-head"><h3>${m ? `Edit Member — ${esc(m.name)}` : onSaved ? 'Add Student' : 'Add Member'} <small class="gu muted" style="font-weight:600">${m ? '' : 'નવા સભ્ય'}</small></h3></div>
    <form id="mb-form">
      <div class="modal-body">
        <div class="grid-2">
          <label class="fld">Member ID / GR No<input type="text" id="mf-no" value="${v('member_no')}" placeholder="${m ? '' : 'blank = auto'}"></label>
          <label class="fld">Type
            <select id="mf-type">${['Student', 'Teacher', 'Staff'].map(t => `<option ${m && m.type === t ? 'selected' : ''}>${t}</option>`).join('')}</select>
          </label>
        </div>
        <label class="fld">Full name · નામ<input type="text" id="mf-name" class="gu" value="${v('name')}" required></label>
        <div class="grid-3 student-fields">
          <label class="fld">Standard · ધોરણ<input type="text" id="mf-std" value="${esc(school.standard)}" placeholder="e.g. 8"></label>
          <label class="fld">Class / Division · વર્ગ<input type="text" id="mf-class" value="${esc(school.division)}" placeholder="e.g. A"></label>
          <label class="fld">Roll No<input type="text" id="mf-roll" value="${v('roll')}" inputmode="numeric"></label>
        </div>
        <label class="fld">Phone<input type="text" id="mf-phone" inputmode="tel" value="${v('phone')}"></label>
        <div id="mf-dupes"></div>
        ${m ? `<label class="fld">Status<select id="mf-active"><option value="1" ${m.active ? 'selected' : ''}>Active</option><option value="0" ${m.active ? '' : 'selected'}>Inactive (left school)</option></select></label>` : ''}
      </div>
      <div class="modal-foot">
        <button type="button" class="btn ghost" onclick="closeModal()">Cancel</button>
        <button type="submit" class="btn">${m ? 'Save Changes' : onSaved ? 'Save & Select Student' : 'Save Member'}</button>
      </div>
    </form>`);
  const syncStudentFields = () => {
    const student = $('#mf-type').value === 'Student';
    ['#mf-std', '#mf-class', '#mf-roll'].forEach(selector => { $(selector).required = student; });
    $('.student-fields').classList.toggle('not-student', !student);
    if (!student) $('#mf-dupes').innerHTML = '';
  };
  const checkDuplicates = debounce(async () => {
    const box = $('#mf-dupes');
    if ($('#mf-type').value !== 'Student') { box.innerHTML = ''; return; }
    const name = $('#mf-name').value.trim();
    const roll = $('#mf-roll').value.trim();
    if (!name && !roll) { box.innerHTML = ''; return; }
    try {
      const query = new URLSearchParams({ name, roll });
      if (m) query.set('exclude_id', m.id);
      const result = await api(`/api/members/duplicates?${query}`);
      box.innerHTML = result.rows.length ? `
        <div class="duplicate-warning">
          <b>Possible student already added</b>
          ${result.rows.map(row => `<div><span class="gu">${esc(row.name)}</span> · ${esc(memberDetails(row))}${row.active ? '' : ' · Inactive'}</div>`).join('')}
        </div>` : '';
    } catch { box.innerHTML = ''; }
  }, 280);
  $('#mf-type').onchange = () => { syncStudentFields(); checkDuplicates(); };
  ['#mf-name', '#mf-std', '#mf-class', '#mf-roll'].forEach(selector => { $(selector).oninput = checkDuplicates; });
  syncStudentFields();
  checkDuplicates();
  $('#mb-form').onsubmit = async e => {
    e.preventDefault();
    const payload = {
      member_no: $('#mf-no').value, name: $('#mf-name').value, type: $('#mf-type').value,
      standard: $('#mf-std').value, class: $('#mf-class').value, roll: $('#mf-roll').value, phone: $('#mf-phone').value,
      active: m ? +$('#mf-active').value : 1,
    };
    try {
      if (m) {
        const result = await api(`/api/members/${m.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        toast('Member updated.');
        if (onSaved) onSaved(result.member);
      } else {
        const r = await api('/api/members', { method: 'POST', body: JSON.stringify(payload) });
        toast(`Member added (ID ${r.member_no}).`);
        if (onSaved) onSaved(r.member);
      }
      closeModal();
      if (curRoute().name === 'members') loadMembers();
    } catch (err) { toast(err.message, 'err'); }
  };
};

App.delMember = async id => {
  const m = state.members.cache.get(id);
  if (!m) return;
  if (!await confirmDlg(`Delete member <b>${esc(m.name)} (${esc(m.member_no)})</b>?<br><span class="muted">Their issue history will also be removed.</span>`)) return;
  try {
    await api(`/api/members/${id}`, { method: 'DELETE' });
    toast('Member deleted.');
    loadMembers();
  } catch (e) { toast(e.message, 'err'); }
};

App.memberBooks = async id => {
  const m = state.members.cache.get(id);
  if (!m) return;
  let d;
  try { d = await api(`/api/issues?status=active&member_id=${id}&size=100`); } catch (e) { toast(e.message, 'err'); return; }
  modal(`
    <div class="modal-head"><h3>Books with ${esc(m.name)}</h3></div>
    <div class="modal-body">
      ${d.rows.length ? d.rows.map(r => `
        <div class="preview ${r.due_date < d.today ? 'warn' : ''}" style="display:flex;gap:10px;align-items:center">
          <div style="flex:1"><b class="gu">${esc(r.title_gu || r.title_en)}</b> <span class="muted">#${esc(r.acc_no)}</span><br>
          <span class="sub">Issued ${fmtDate(r.issue_date)} · ${r.due_date < d.today ? `<b style="color:var(--red)">overdue since ${fmtDate(r.due_date)}</b>` : `due ${fmtDate(r.due_date)}`}</span></div>
          <button class="btn ghost small" onclick="closeModal();App.quickReturn(${r.id},'${esc(r.acc_no)}')">Return</button>
        </div>`).join('') : '<div class="empty">No books issued.</div>'}
    </div>
    <div class="modal-foot"><button class="btn ghost" onclick="closeModal()">Close</button></div>`);
};

// ----- users -----
App.approveAccess = async id => {
  const request = state.accessCache && state.accessCache.get(id);
  if (!request) return;
  const confirmed = await confirmDlg(
    `Approve <b>${esc(request.name)}</b> (${esc(request.username)}) as Staff?<br><span class="muted">They will be able to sign in with the password they requested.</span>`,
    'Approve access',
    false,
  );
  if (!confirmed) return;
  try {
    await api(`/api/access-requests/${id}/approve`, { method: 'POST' });
    toast(`Access approved for ${request.username}.`);
    loadUsers();
  } catch (e) { toast(e.message, 'err'); }
};

App.rejectAccess = async id => {
  const request = state.accessCache && state.accessCache.get(id);
  if (!request) return;
  if (!await confirmDlg(`Reject the access request from <b>${esc(request.name)}</b> (${esc(request.username)})?`, 'Reject request')) return;
  try {
    await api(`/api/access-requests/${id}/reject`, { method: 'POST' });
    toast('Access request rejected.');
    loadUsers();
  } catch (e) { toast(e.message, 'err'); }
};

App.userModal = id => {
  const u = id ? state.usersCache.get(id) : null;
  if (u && u.is_owner) return toast('The main Owner account is protected.', 'err');
  modal(`
    <div class="modal-head"><h3>${u ? `Edit User — ${esc(u.username)}` : 'Add User'}</h3></div>
    <form id="us-form">
      <div class="modal-body">
        ${u ? '' : `<label class="fld">Username / Email<input type="text" id="uf-user" maxlength="80" autocomplete="username" autocapitalize="none" required></label>`}
        <label class="fld">Display name<input type="text" id="uf-name" value="${u ? esc(u.name) : ''}" required></label>
        <label class="fld">Role
          <select id="uf-role">
            <option value="staff" ${u && u.role === 'staff' ? 'selected' : ''}>Staff — books, members, issue/return</option>
            <option value="admin" ${u && u.role === 'admin' ? 'selected' : ''}>Admin — library records, including delete</option>
          </select>
        </label>
        <label class="fld">${u ? 'New password (leave blank to keep current)' : 'Password'}<input type="password" id="uf-pass" maxlength="128" autocomplete="new-password" ${u ? '' : 'required'}></label>
        <label class="fld">${u ? 'Confirm new password' : 'Confirm password'}<input type="password" id="uf-confirm" maxlength="128" autocomplete="new-password" ${u ? '' : 'required'}></label>
        <div class="password-rules">${esc(PASSWORD_HINT)}</div>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn ghost" onclick="closeModal()">Cancel</button>
        <button type="submit" class="btn">${u ? 'Save Changes' : 'Create User'}</button>
      </div>
    </form>`, { narrow: true });
  $('#us-form').onsubmit = async e => {
    e.preventDefault();
    const password = $('#uf-pass').value;
    const confirmPassword = $('#uf-confirm').value;
    if (password) {
      const problem = passwordProblem(password);
      if (problem) return toast(problem, 'err');
      if (password !== confirmPassword) return toast('Passwords do not match.', 'err');
    } else if (!u) {
      return toast('Password is required.', 'err');
    }
    try {
      if (u) {
        await api(`/api/users/${u.id}`, { method: 'PUT', body: JSON.stringify({ name: $('#uf-name').value, role: $('#uf-role').value, password: password || undefined, confirmPassword: password ? confirmPassword : undefined }) });
        toast('User updated.');
      } else {
        await api('/api/users', { method: 'POST', body: JSON.stringify({ username: $('#uf-user').value, name: $('#uf-name').value, role: $('#uf-role').value, password, confirmPassword }) });
        toast('User created.');
      }
      closeModal();
      loadUsers();
    } catch (err) { toast(err.message, 'err'); }
  };
};

App.delUser = async id => {
  const u = state.usersCache.get(id);
  if (!u) return;
  if (!await confirmDlg(`Delete user <b>${esc(u.username)}</b>? They will no longer be able to sign in.`)) return;
  try {
    await api(`/api/users/${id}`, { method: 'DELETE' });
    toast('User deleted.');
    loadUsers();
  } catch (e) { toast(e.message, 'err'); }
};

// ----- pagination handlers -----
App.bkPage = p => { state.books.page = p; loadBooks(); };
App.mbPage = p => { state.members.page = p; loadMembers(); };
App.ciPage = p => { state.issues.page = p; loadIssues(); };

// ---------------- go ----------------
boot();
