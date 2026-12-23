'use strict';
/* 🦂 বিচ্ছু ZIP Upload — Author 𝕸𝖎𝖑𝖔𝖓 (MD Milon Sarkar) · BD BOT TEAM
   নিজের code: ZIP/file upload, repo/file/branch/history manage — ফোন থেকেই।
   Token শুধু api.github.com-এ যায়, অন্য কারো server-এ নয়। */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TOKEN_KEY = 'bicchu_zip_token';
const REPOS_CACHE_KEY = 'bicchu_zip_repos_cache';
const USER_CACHE_KEY = 'bicchu_zip_user_cache';
const PINS_KEY = 'bicchu_zip_pins';
let token = '';
let me = null;
let repos = [];
let selectedRepo = null;
let currentPath = '';
let currentFiles = [];
let editorFile = null; // {path, sha, isImage}
let imageState = null; // {canvas, dirty}
let uploadState = null;
let langFilter = '';
let branches = [];
const busy = new Set();
const pins = new Set(JSON.parse(localStorage.getItem(PINS_KEY) || '[]'));

async function gh(path, { method = 'GET', body, raw = false } = {}) {
  const res = await fetch('https://api.github.com' + path, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: raw ? 'application/vnd.github+json' : 'application/vnd.github+json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (raw) {
    if (!res.ok) { const e = new Error('GitHub error ' + res.status); e.status = res.status; throw e; }
    return res;
  }
  let data = null;
  try { data = await res.json(); } catch { /* খালি উত্তর */ }
  if (!res.ok) {
    const err = new Error((data && data.message) || ('GitHub error ' + res.status));
    err.status = res.status;
    throw err;
  }
  return data;
}
function showMsg(el, text, isError) {
  if (!el) return;
  el.textContent = text || '';
  el.className = 'msg' + (text ? '' : ' hidden') + (isError ? ' err' : '');
}
function encPath(p) { return String(p).split('/').map(encodeURIComponent).join('/'); }
function currentBranch() {
  return $('branch-select').value || (selectedRepo && selectedRepo.default_branch) || 'main';
}
async function withBusy(key, btn, label, fn) {
  if (busy.has(key)) return;
  busy.add(key);
  const old = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; if (label) btn.textContent = label; }
  try { return await fn(); }
  finally {
    busy.delete(key);
    if (btn) { btn.disabled = false; if (label) btn.textContent = old; }
  }
}
let confirmResolve = null;
function askConfirm(title, text, yesLabel = 'হ্যাঁ, করুন') {
  $('confirm-title').textContent = title;
  $('confirm-text').textContent = text;
  $('confirm-yes').textContent = yesLabel;
  $('confirm-overlay').classList.remove('hidden');
  return new Promise(resolve => { confirmResolve = resolve; });
}
function closeConfirm(value) {
  $('confirm-overlay').classList.add('hidden');
  if (confirmResolve) { confirmResolve(value); confirmResolve = null; }
}
$('confirm-yes').addEventListener('click', () => closeConfirm(true));
$('confirm-no').addEventListener('click', () => closeConfirm(false));
$('confirm-overlay').addEventListener('click', e => { if (e.target === e.currentTarget) closeConfirm(false); });

// ---------- Pure logic ----------
/* ZIP-PURE-START */
const ZIP_MAX_FILES = 2000;
const ZIP_MAX_FILE_BYTES = 95 * 1024 * 1024;
const ZIP_WARN_FILE_BYTES = 25 * 1024 * 1024;
const ZIP_MAX_TOTAL_BYTES = 150 * 1024 * 1024;
function zipSanitizePath(raw) {
  let p = String(raw || '').replace(/\\/g, '/').replace(/\0/g, '');
  p = p.replace(/^[a-zA-Z]:\//, '').replace(/^\/+/, '');
  const parts = [];
  for (const part of p.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') return null;
    parts.push(part);
  }
  return parts.length ? parts.join('/') : null;
}
function zipIsIgnored(path) {
  const parts = path.split('/');
  const base = parts[parts.length - 1];
  if (parts.some(x => x === '.git' || x === 'node_modules' || x === '__MACOSX')) return true;
  return base === '.DS_Store' || base === 'Thumbs.db' || base === 'desktop.ini' || base.startsWith('._');
}
function zipIsSensitive(path) {
  const base = path.split('/').pop().toLowerCase();
  if (base === 'config.example.json' || base === '.env.example') return false;
  return base === 'config.json' || base === '.env' || base.startsWith('.env.') ||
    base === 'account.txt' || base === 'appstate.json' || base === 'credentials.json' ||
    /^cookie/.test(base) || /^token/.test(base) ||
    base.endsWith('.pem') || base.endsWith('.key') || base.startsWith('id_rsa');
}
function zipCommonTopFolder(paths) {
  if (!paths.length || paths.some(p => !p.includes('/'))) return '';
  const top = paths[0].split('/')[0];
  return paths.every(p => p.split('/')[0] === top) ? top : '';
}
function zipPlan(entries, { flatten = true, includeSensitive = false, targetFolder = '' } = {}) {
  const rejected = [];
  const clean = [];
  for (const e of entries || []) {
    if (e.dir) continue;
    const p = zipSanitizePath(e.path);
    if (!p) { rejected.push(String(e.path || '')); continue; }
    clean.push({ origPath: p, size: Number(e.size) || 0, ref: e.ref });
  }
  const top = flatten ? zipCommonTopFolder(clean.map(x => x.origPath)) : '';
  const folder = zipSanitizePath(targetFolder) || '';
  const byPath = new Map();
  const ignored = [];
  const sensitive = [];
  const big = [];
  for (const item of clean) {
    let path = top ? item.origPath.slice(top.length + 1) : item.origPath;
    if (!path || zipIsIgnored(path)) { ignored.push(item.origPath); continue; }
    if (folder) path = folder + '/' + path;
    if (item.size > ZIP_MAX_FILE_BYTES) { rejected.push(item.origPath); continue; }
    const isSens = zipIsSensitive(path);
    if (isSens) sensitive.push(path);
    if (isSens && !includeSensitive) { ignored.push(item.origPath); continue; }
    if (item.size > ZIP_WARN_FILE_BYTES) big.push(path);
    byPath.set(path, { path, origPath: item.origPath, size: item.size, ref: item.ref, sensitive: isSens });
  }
  const files = [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path));
  return {
    files, ignored, rejected, sensitive, big, flattened: top,
    totalSize: files.reduce((sum, f) => sum + f.size, 0),
  };
}
function zipFormatBytes(n) {
  if (!n) return '0 KB';
  if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + ' KB';
  return (n / (1024 * 1024)).toFixed(1) + ' MB';
}
function repoStats(list) {
  const repos = list || [];
  return {
    total: repos.length,
    private: repos.filter(r => r.private).length,
    public: repos.filter(r => !r.private).length,
    stars: repos.reduce((s, r) => s + (r.stargazers_count || 0), 0),
    forks: repos.reduce((s, r) => s + (r.forks_count || 0), 0),
  };
}
function languageCounts(list) {
  const counts = {};
  for (const r of list || []) if (r.language) counts[r.language] = (counts[r.language] || 0) + 1;
  return Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}
function filterRepos(list, { query = '', language = '', sort = 'updated', pinned = new Set() } = {}) {
  const q = String(query).trim().toLowerCase();
  const shown = (list || []).filter(r =>
    (!q || r.full_name.toLowerCase().includes(q)) &&
    (!language || r.language === language));
  const by = {
    name: (a, b) => a.full_name.localeCompare(b.full_name),
    stars: (a, b) => (b.stargazers_count || 0) - (a.stargazers_count || 0),
    updated: (a, b) => new Date(b.pushed_at || b.updated_at || 0) - new Date(a.pushed_at || a.updated_at || 0),
  }[sort] || (() => 0);
  return shown.sort((a, b) => (pinned.has(b.full_name) - pinned.has(a.full_name)) || by(a, b));
}
function parentPath(p) {
  const clean = zipSanitizePath(p) || '';
  const idx = clean.lastIndexOf('/');
  return idx === -1 ? '' : clean.slice(0, idx);
}
function joinPath(base, name) {
  const b = zipSanitizePath(base) || '';
  const n = zipSanitizePath(name) || '';
  return b ? (n ? b + '/' + n : b) : n;
}
function isImagePath(p) { return /\.(png|jpe?g|gif|webp|svg|bmp|ico)$/i.test(String(p || '')); }
function isProbablyTextPath(p) {
  return !/\.(png|jpe?g|gif|webp|bmp|ico|zip|gz|tar|pdf|mp3|mp4|mov|woff2?|ttf|eot|exe|dll|so|dylib)$/i.test(String(p || ''));
}
function validBranchName(name) {
  return /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(String(name || '')) &&
    !String(name).includes('..') && !String(name).endsWith('/') && !String(name).endsWith('.lock');
}
/* ZIP-PURE-END */

function b64ToText(b64) {
  const bin = atob(String(b64 || '').replace(/\n/g, ''));
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
function textToB64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(bin);
}
async function fileToB64(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 32768) bin += String.fromCharCode(...buf.subarray(i, i + 32768));
  return btoa(bin);
}
async function entryToB64(ref) {
  if (ref && typeof ref.async === 'function') return ref.async('base64'); // JSZip entry
  if (ref && typeof ref.arrayBuffer === 'function') return fileToB64(ref); // File
  throw new Error('ফাইল পড়া যায়নি');
}
async function gitBlobSha(base64Content, size) {
  // Git blob hash: sha1("blob <size>\0" + content) — একই ফাইল skip করতে
  const bin = atob(base64Content);
  const content = Uint8Array.from(bin, c => c.charCodeAt(0));
  const header = new TextEncoder().encode(`blob ${size ?? content.length}\0`);
  const all = new Uint8Array(header.length + content.length);
  all.set(header); all.set(content, header.length);
  const digest = await crypto.subtle.digest('SHA-1', all);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// ---------- Login / offline ----------
function showApp(user, offline) {
  me = user;
  $('user-avatar').src = user.avatar_url || '';
  $('user-name').textContent = '@' + user.login;
  $('user-box').classList.remove('hidden');
  $('login-view').classList.add('hidden');
  $('app-view').classList.remove('hidden');
  $('offline-banner').classList.toggle('hidden', !offline);
}
async function login(rawToken, { silent = false } = {}) {
  token = String(rawToken || '').trim();
  const errBox = $('login-error');
  if (!token) { showMsg(errBox, 'আগে GitHub token বসান।', true); return false; }
  const btn = $('login-btn');
  btn.disabled = true; btn.textContent = '⏳ Login হচ্ছে...';
  try {
    const user = await gh('/user');
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_CACHE_KEY, JSON.stringify({ login: user.login, avatar_url: user.avatar_url }));
    showApp(user, false);
    showMsg(errBox, '');
    await loadRepos();
    return true;
  } catch (e) {
    if (e.status === 401 || e.status === 403) {
      token = ''; me = null;
      localStorage.removeItem(TOKEN_KEY);
      if (!silent) showMsg(errBox, 'Token ঠিক নয় বা মেয়াদ শেষ। নতুন token বানিয়ে আবার বসান।', true);
      return false;
    }
    // Internet সমস্যা — token মুছব না, cache থেকে offline দেখাব
    const cachedUser = JSON.parse(localStorage.getItem(USER_CACHE_KEY) || 'null');
    const cachedRepos = JSON.parse(localStorage.getItem(REPOS_CACHE_KEY) || '[]');
    if (cachedUser && cachedRepos.length) {
      repos = cachedRepos;
      showApp(cachedUser, true);
      renderDashboard(); renderRepos();
      return true;
    }
    if (!silent) showMsg(errBox, 'Login হয়নি: ' + e.message, true);
    return false;
  } finally {
    btn.disabled = false; btn.textContent = '🔐 Login করুন';
  }
}
$('login-btn').addEventListener('click', () => login($('token-input').value));
$('token-input').addEventListener('keydown', e => { if (e.key === 'Enter') login($('token-input').value); });
$('logout-btn').addEventListener('click', async () => {
  if (!await askConfirm('Logout করবেন?', 'Save করা token এই browser থেকে মুছে যাবে। আবার login করতে token লাগবে।', 'Logout')) return;
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(REPOS_CACHE_KEY);
  localStorage.removeItem(USER_CACHE_KEY);
  location.reload();
});

// ---------- Dashboard + repo list ----------
async function loadRepos() {
  const list = $('repo-list');
  if (!repos.length) list.innerHTML = '<p class="muted">⏳ Repo আনা হচ্ছে...</p>';
  try {
    const fresh = [];
    for (let page = 1; page <= 5; page++) {
      const batch = await gh(`/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator&page=${page}`);
      fresh.push(...batch);
      if (batch.length < 100) break;
    }
    repos = fresh;
    localStorage.setItem(REPOS_CACHE_KEY, JSON.stringify(repos));
    $('offline-banner').classList.add('hidden');
    renderDashboard(); renderRepos();
  } catch (e) {
    const cached = JSON.parse(localStorage.getItem(REPOS_CACHE_KEY) || '[]');
    if (cached.length) {
      repos = cached;
      $('offline-banner').classList.remove('hidden');
      renderDashboard(); renderRepos();
    } else {
      list.innerHTML = `<p class="msg err">Repo আনা যায়নি: ${esc(e.message)}</p>`;
    }
  }
}
function renderDashboard() {
  const s = repoStats(repos);
  $('stats').innerHTML = [
    ['📁', s.total, 'মোট Repo'], ['🔒', s.private, 'Private'], ['🌐', s.public, 'Public'],
    ['⭐', s.stars, 'Star'], ['🍴', s.forks, 'Fork'],
  ].map(([icon, n, label]) => `<div class="stat"><b>${icon} ${n}</b><span>${label}</span></div>`).join('');
  const langs = languageCounts(repos);
  $('lang-filter').innerHTML =
    `<button type="button" class="chip${!langFilter ? ' active' : ''}" data-lang="">সব</button>` +
    langs.map(([lang, n]) => `<button type="button" class="chip${langFilter === lang ? ' active' : ''}" data-lang="${esc(lang)}">${esc(lang)} ${n}</button>`).join('');
}
$('lang-filter').addEventListener('click', e => {
  const chip = e.target.closest('[data-lang]');
  if (!chip) return;
  langFilter = chip.dataset.lang;
  renderDashboard(); renderRepos();
});
function renderRepos() {
  const shown = filterRepos(repos, {
    query: $('repo-search').value, language: langFilter,
    sort: $('repo-sort').value, pinned: pins,
  });
  const list = $('repo-list');
  if (!shown.length) {
    list.innerHTML = '<p class="muted">কোনো repo পাওয়া যায়নি। নিচে নতুন repo বানাতে পারবেন।</p>';
    return;
  }
  list.innerHTML = shown.map(r => `
    <div class="repo-item${selectedRepo && selectedRepo.full_name === r.full_name ? ' selected' : ''}">
      <button type="button" class="repo-main" data-repo="${esc(r.full_name)}">
        <span class="name">${esc(r.full_name)}</span><br>
        <span class="meta">🌿 ${esc(r.default_branch || 'main')}${r.language ? ' · ' + esc(r.language) : ''} · ⭐ ${r.stargazers_count || 0} · 🍴 ${r.forks_count || 0}</span>
      </button>
      <span class="badge ${r.private ? 'pri' : 'pub'}">${r.private ? '🔒 Private' : '🌐 Public'}</span>
      <button type="button" class="pin-btn" data-pin="${esc(r.full_name)}" aria-label="Pin করুন">${pins.has(r.full_name) ? '📌' : '📍'}</button>
    </div>`).join('');
}
$('repo-search').addEventListener('input', renderRepos);
$('repo-sort').addEventListener('change', renderRepos);
$('refresh-btn').addEventListener('click', () => withBusy('repos', $('refresh-btn'), '⏳', loadRepos));
$('repo-list').addEventListener('click', e => {
  const pin = e.target.closest('[data-pin]');
  if (pin) {
    const name = pin.dataset.pin;
    if (pins.has(name)) pins.delete(name); else pins.add(name);
    localStorage.setItem(PINS_KEY, JSON.stringify([...pins]));
    renderRepos();
    return;
  }
  const item = e.target.closest('[data-repo]');
  if (!item) return;
  const repo = repos.find(r => r.full_name === item.dataset.repo);
  if (repo) selectRepo(repo);
});
async function selectRepo(repo) {
  selectedRepo = repo;
  currentPath = '';
  editorFile = null;
  $('editor').classList.add('hidden');
  renderRepos();
  $('workspace').classList.remove('hidden');
  $('workspace-title').textContent = '🦂 ' + repo.full_name;
  $('workspace-meta').textContent = `${repo.private ? '🔒 Private' : '🌐 Public'}${repo.language ? ' · ' + repo.language : ''} · ⭐ ${repo.stargazers_count || 0} · 🍴 ${repo.forks_count || 0}`;
  $('workspace').scrollIntoView({ behavior: 'smooth', block: 'start' });
  await loadBranches();
  loadFiles();
  loadHistory();
}
$('branch-select').addEventListener('change', () => {
  currentPath = '';
  renderBranchList();
  loadFiles();
  loadHistory();
});

// ---------- নতুন repo ----------
$('create-repo-btn').addEventListener('click', () => withBusy('create-repo', $('create-repo-btn'), '⏳ বানানো হচ্ছে...', async () => {
  const name = $('new-repo-name').value.trim();
  const msg = $('create-repo-msg');
  if (!/^[A-Za-z0-9._-]+$/.test(name)) {
    showMsg(msg, 'Repo-র নামে শুধু English অক্ষর, সংখ্যা, - _ . চলবে।', true);
    return;
  }
  try {
    const repo = await gh('/user/repos', {
      method: 'POST',
      body: { name, private: $('new-repo-private').checked, auto_init: false,
        description: 'Created with Bicchu ZIP Upload 🦂' },
    });
    repos.unshift(repo);
    localStorage.setItem(REPOS_CACHE_KEY, JSON.stringify(repos));
    renderDashboard();
    showMsg(msg, `✅ Repo তৈরি: ${repo.full_name} — এখন ZIP বেছে upload করুন।`);
    selectRepo(repo);
  } catch (e) {
    showMsg(msg, 'Repo বানানো যায়নি: ' + e.message, true);
  }
}));

// ---------- Tabs ----------
document.querySelector('.tabs').addEventListener('click', e => {
  const tab = e.target.closest('[data-tab]');
  if (!tab) return;
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t === tab));
  for (const name of ['upload', 'files', 'history', 'branches', 'more']) {
    $('tab-' + name).classList.toggle('hidden', name !== tab.dataset.tab);
  }
});

// ---------- Upload (ZIP / ফাইল / folder) ----------
async function loadJSZip() {
  if (window.JSZip) return window.JSZip;
  const urls = [
    'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
    'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js',
  ];
  for (const url of urls) {
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('timeout')), 15000);
        const script = document.createElement('script');
        script.src = url;
        script.onload = () => { clearTimeout(timer); resolve(); };
        script.onerror = () => { clearTimeout(timer); reject(new Error('load failed')); };
        document.head.appendChild(script);
      });
      if (window.JSZip) return window.JSZip;
    } catch { /* পরের CDN */ }
  }
  throw new Error('ZIP খোলার tool load হয়নি। Internet ঠিক করে আবার চেষ্টা করুন।');
}
function uploadStatus(text, isError) { showMsg($('zip-status'), text, isError); }
function renderPreview() {
  const btn = $('zip-upload-btn');
  if (!uploadState || !uploadState.rawEntries) { btn.disabled = true; return; }
  const includeSensitive = $('zip-include-sensitive').checked;
  const plan = zipPlan(uploadState.rawEntries, {
    flatten: $('zip-flatten').checked,
    includeSensitive,
    targetFolder: $('upload-folder').value,
  });
  uploadState.plan = plan;
  const lines = [`📄 <strong>${plan.files.length}টা ফাইল</strong> উঠবে · মোট ${zipFormatBytes(plan.totalSize)}`];
  if (plan.flattened) lines.push(`📂 উপরের folder "${esc(plan.flattened)}" বাদ দিয়ে ভিতরের ফাইল উঠবে`);
  if (plan.ignored.length) lines.push(`🚫 ${plan.ignored.length}টা বাদ যাবে (node_modules/.git/অপ্রয়োজনীয় বা সাবধানতার ফাইল)`);
  if (plan.sensitive.length && !includeSensitive) {
    lines.push(`⚠️ সাবধানতার ফাইল বাদ থাকবে: ${plan.sensitive.slice(0, 5).map(esc).join(', ')}${plan.sensitive.length > 5 ? '…' : ''}`);
  }
  if (plan.sensitive.length && includeSensitive) {
    lines.push(`⚠️ সাবধান: ${plan.sensitive.length}টা config/cookie জাতীয় ফাইলও উঠবে — token/cookie থাকলে repo যারা দেখতে পায় তারা পেয়ে যাবে!`);
  }
  if (plan.big.length) lines.push(`⚠️ বড় ফাইল আছে (${plan.big.slice(0, 3).map(esc).join(', ')}) — সময় লাগতে পারে`);
  if (plan.rejected.length) lines.push(`⛔ ${plan.rejected.length}টা ফাইল তোলা যাবে না (খুব বড় বা ভুল path)`);
  if (plan.files.length > ZIP_MAX_FILES) lines.push(`⛔ ফাইল অনেক বেশি — সর্বোচ্চ ${ZIP_MAX_FILES}টা একবারে`);
  if (plan.totalSize > ZIP_MAX_TOTAL_BYTES) lines.push(`⛔ মোট ${zipFormatBytes(ZIP_MAX_TOTAL_BYTES)}-এর বেশি একবারে তোলা যাবে না`);
  $('zip-preview').innerHTML = lines.join('<br>');
  btn.disabled = !plan.files.length || plan.files.length > ZIP_MAX_FILES ||
    plan.totalSize > ZIP_MAX_TOTAL_BYTES || uploadState.uploading;
}
for (const id of ['zip-flatten', 'zip-include-sensitive']) $(id).addEventListener('change', renderPreview);
$('upload-folder').addEventListener('input', renderPreview);
function setRawEntries(raw, label) {
  if (!raw.some(x => !x.dir)) throw new Error('কোনো ফাইল পাওয়া যায়নি।');
  uploadState = { rawEntries: raw, plan: null, uploading: false, cancelled: false, done: false };
  uploadStatus('');
  renderPreview();
  $('zip-upload-btn').textContent = '📦 Upload করুন';
  if (label) $('zip-preview').innerHTML = `<strong>${esc(label)}</strong><br>` + $('zip-preview').innerHTML;
}
$('zip-file').addEventListener('change', async e => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  uploadState = null;
  uploadStatus('⏳ ZIP পড়া হচ্ছে...');
  $('zip-upload-btn').disabled = true;
  try {
    const JSZip = await loadJSZip();
    const zip = await JSZip.loadAsync(file);
    const raw = [];
    zip.forEach((relativePath, entry) => {
      raw.push({ path: relativePath, dir: entry.dir,
        size: (entry._data && entry._data.uncompressedSize) || 0, ref: entry });
    });
    setRawEntries(raw, file.name);
  } catch (err) {
    uploadState = null;
    uploadStatus(/tool load|কোনো ফাইল/.test(err.message) ? err.message
      : 'ZIP ফাইলটা পড়া যায়নি। ঠিক ZIP ফাইল কিনা দেখে আবার বেছে নিন।', true);
  }
});
function plainFileEntries(fileList) {
  return [...fileList].map(f => ({
    path: f.webkitRelativePath || f.name, dir: false, size: f.size, ref: f,
  }));
}
$('plain-files').addEventListener('change', e => {
  if (!e.target.files.length) return;
  try { setRawEntries(plainFileEntries(e.target.files), `${e.target.files.length}টা ফাইল বাছাই করা হয়েছে`); }
  catch (err) { uploadStatus(err.message, true); }
});
$('folder-files').addEventListener('change', e => {
  if (!e.target.files.length) return;
  try { setRawEntries(plainFileEntries(e.target.files), 'Folder বাছাই করা হয়েছে'); }
  catch (err) { uploadStatus(err.message, true); }
});
$('zip-cancel-btn').addEventListener('click', () => {
  if (uploadState && uploadState.uploading) {
    uploadState.cancelled = true;
    uploadStatus('⏳ Upload থামানো হচ্ছে — branch বদলানোর আগেই থামবে, অর্ধেক commit হবে না।', true);
  }
});

// এক commit-এ tree বদল: entries [{path, sha|null}] — delete-এ sha null
async function commitTree(repo, branch, entries, message) {
  let headSha = null;
  let baseTreeSha = null;
  try {
    const ref = await gh(`/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`);
    headSha = ref.object.sha;
    const headCommit = await gh(`/repos/${repo}/git/commits/${headSha}`);
    baseTreeSha = headCommit.tree.sha;
  } catch (e) {
    if (e.status !== 404) throw e;
  }
  const tree = await gh(`/repos/${repo}/git/trees`, {
    method: 'POST',
    body: { ...(baseTreeSha ? { base_tree: baseTreeSha } : {}),
      tree: entries.map(en => ({ path: en.path, mode: '100644', type: 'blob', sha: en.sha })) },
  });
  const commit = await gh(`/repos/${repo}/git/commits`, {
    method: 'POST',
    body: { message, tree: tree.sha, parents: headSha ? [headSha] : [] },
  });
  if (headSha) {
    await gh(`/repos/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, {
      method: 'PATCH', body: { sha: commit.sha, force: false },
    });
  } else {
    await gh(`/repos/${repo}/git/refs`, {
      method: 'POST', body: { ref: `refs/heads/${branch}`, sha: commit.sha },
    });
  }
  return commit;
}
async function existingBlobMap(repo, branch) {
  try {
    const tree = await gh(`/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
    const map = new Map();
    for (const item of tree.tree || []) if (item.type === 'blob') map.set(item.path, item.sha);
    return map;
  } catch { return new Map(); }
}
async function doUpload() {
  if (!selectedRepo) return uploadStatus('আগে উপরে repo বেছে নিন।', true);
  if (!uploadState || uploadState.uploading || !uploadState.plan || !uploadState.plan.files.length) return;
  const repo = selectedRepo.full_name;
  const branch = currentBranch();
  const files = uploadState.plan.files;
  const message = $('zip-message').value.trim() || 'Update code via Bicchu ZIP Upload 📦';
  uploadState.uploading = true;
  uploadState.cancelled = false;
  uploadState.done = false;
  const btn = $('zip-upload-btn');
  btn.disabled = true;
  btn.textContent = '⏳ Upload হচ্ছে...';
  $('zip-cancel-btn').classList.remove('hidden');
  const lockIds = ['zip-file', 'plain-files', 'folder-files', 'zip-flatten', 'zip-include-sensitive', 'zip-message', 'upload-folder', 'branch-select'];
  for (const id of lockIds) $(id).disabled = true;
  $('zip-progress-wrap').classList.remove('hidden');
  const bar = $('zip-progress-bar');
  const progressText = $('zip-progress-text');
  const setProgress = (done, label) => {
    bar.style.width = Math.round((done / files.length) * 100) + '%';
    progressText.textContent = label;
  };
  try {
    const existing = await existingBlobMap(repo, branch);
    const treeEntries = [];
    let done = 0;
    let skipped = 0;
    for (let i = 0; i < files.length; i += 4) {
      if (uploadState.cancelled) throw new Error('__cancelled__');
      const chunk = files.slice(i, i + 4);
      const results = await Promise.all(chunk.map(async file => {
        const content = await entryToB64(file.ref);
        const sha = await gitBlobSha(content, file.size);
        if (existing.get(file.path) === sha) return { file, skipped: true };
        let lastError = null;
        for (let attempt = 1; attempt <= 3; attempt++) {
          try {
            const blob = await gh(`/repos/${repo}/git/blobs`, {
              method: 'POST', body: { content, encoding: 'base64' },
            });
            return { file, sha: blob.sha };
          } catch (e) {
            lastError = e;
            if (attempt < 3) await new Promise(r => setTimeout(r, attempt * 1200));
          }
        }
        throw new Error(`"${file.path}" তোলা যায়নি: ${lastError.message}`);
      }));
      for (const r of results) {
        done++;
        if (r.skipped) skipped++;
        else treeEntries.push({ path: r.file.path, sha: r.sha });
        setProgress(done, `📤 ${done}/${files.length} — ${r.file.path}${r.skipped ? ' (একই ফাইল, skip)' : ''}`);
      }
    }
    if (uploadState.cancelled) throw new Error('__cancelled__');
    if (!treeEntries.length) {
      bar.style.width = '100%';
      progressText.textContent = `✅ সব ফাইলই repo-তে একই আছে — নতুন commit লাগেনি (${skipped}টা skip)।`;
      uploadStatus('');
      btn.textContent = '✅ হয়ে গেছে';
      uploadState.done = true;
      return;
    }
    setProgress(files.length, '⏳ একটাই commit বানানো হচ্ছে...');
    const commit = await commitTree(repo, branch, treeEntries, message);
    uploadState.done = true;
    bar.style.width = '100%';
    progressText.innerHTML = `✅ হয়ে গেছে! ${treeEntries.length}টা ফাইল এক commit-এ উঠেছে${skipped ? `, ${skipped}টা একই বলে skip` : ''}। ` +
      `<a href="https://github.com/${esc(repo)}/commit/${esc(commit.sha)}" target="_blank" rel="noopener">Commit দেখুন</a>`;
    uploadStatus('');
    btn.textContent = '✅ হয়ে গেছে';
    loadFiles(); loadHistory();
  } catch (e) {
    if (e.message === '__cancelled__') {
      uploadStatus('Upload থামানো হয়েছে। Repo-তে কিছু বদলায়নি।', true);
    } else {
      const hint = files.some(f => f.path.startsWith('.github/workflows/'))
        ? ' (workflow ফাইল তুলতে token-এ workflow permission লাগবে)' : '';
      uploadStatus('Upload হয়নি: ' + e.message + hint + ' — অর্ধেক কিছু ওঠেনি, আবার চেষ্টা করতে পারবেন।', true);
    }
    btn.disabled = false;
    btn.textContent = '🔄 আবার Upload করুন';
  } finally {
    uploadState.uploading = false;
    $('zip-cancel-btn').classList.add('hidden');
    for (const id of lockIds) $(id).disabled = false;
  }
}
$('zip-upload-btn').addEventListener('click', doUpload);

// ---------- File browser ----------
function fileStatus(text, isError) { showMsg($('file-status'), text, isError); }
async function loadFiles() {
  if (!selectedRepo) return;
  const repo = selectedRepo.full_name;
  const branch = currentBranch();
  $('file-path').textContent = '/' + currentPath;
  $('file-up-btn').disabled = !currentPath;
  $('file-list').innerHTML = '<p class="muted">⏳ ফাইল আনা হচ্ছে...</p>';
  try {
    const items = await gh(`/repos/${repo}/contents/${encPath(currentPath)}?ref=${encodeURIComponent(branch)}`);
    currentFiles = (Array.isArray(items) ? items : [items])
      .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
    renderFiles();
    fileStatus('');
  } catch (e) {
    if (e.status === 404) {
      currentFiles = [];
      $('file-list').innerHTML = '<p class="muted">এখানে কোনো ফাইল নেই (খালি repo বা folder)। ZIP upload করুন বা নতুন ফাইল বানান।</p>';
      fileStatus('');
    } else {
      $('file-list').innerHTML = '';
      fileStatus('ফাইল আনা যায়নি: ' + e.message, true);
    }
  }
  updateDeleteSelected();
}
function renderFiles() {
  if (!currentFiles.length) {
    $('file-list').innerHTML = '<p class="muted">কোনো ফাইল নেই।</p>';
    return;
  }
  $('file-list').innerHTML = currentFiles.map(item => {
    const icon = item.type === 'dir' ? '📂' : isImagePath(item.name) ? '🖼️' : '📄';
    const meta = item.type === 'dir' ? 'folder' : zipFormatBytes(item.size || 0);
    return `<div class="file-item">
      ${item.type === 'file' ? `<input type="checkbox" class="file-check" data-path="${esc(item.path)}" aria-label="বাছাই করুন">` : '<span class="check-spacer"></span>'}
      <button type="button" class="file-main" data-open="${esc(item.path)}" data-type="${esc(item.type)}">
        <span class="name">${icon} ${esc(item.name)}</span><br><span class="meta">${meta}</span>
      </button>
      ${item.type === 'file' ? `<button type="button" class="btn ghost small" data-rename="${esc(item.path)}">✏️</button>
      <button type="button" class="btn danger small" data-delete="${esc(item.path)}">🗑</button>` : ''}
    </div>`;
  }).join('');
}
function updateDeleteSelected() {
  const n = document.querySelectorAll('.file-check:checked').length;
  const btn = $('delete-selected-btn');
  btn.disabled = !n;
  btn.textContent = n ? `🗑 বাছাই করা ${n}টা মুছুন` : '🗑 বাছাই করা মুছুন';
}
$('file-list').addEventListener('change', e => {
  if (e.target.classList.contains('file-check')) updateDeleteSelected();
});
$('file-up-btn').addEventListener('click', () => { currentPath = parentPath(currentPath); loadFiles(); });
$('file-refresh-btn').addEventListener('click', loadFiles);
$('file-list').addEventListener('click', async e => {
  const renameBtn = e.target.closest('[data-rename]');
  if (renameBtn) return renameFile(renameBtn.dataset.rename);
  const deleteBtn = e.target.closest('[data-delete]');
  if (deleteBtn) return deleteFiles([deleteBtn.dataset.delete]);
  const open = e.target.closest('[data-open]');
  if (!open) return;
  if (open.dataset.type === 'dir') {
    currentPath = open.dataset.open;
    loadFiles();
  } else {
    openFile(open.dataset.open);
  }
});
async function openFile(path) {
  if (!selectedRepo) return;
  const repo = selectedRepo.full_name;
  const branch = currentBranch();
  fileStatus('⏳ ফাইল খোলা হচ্ছে...');
  try {
    const data = await gh(`/repos/${repo}/contents/${encPath(path)}?ref=${encodeURIComponent(branch)}`);
    if (Array.isArray(data) || data.type !== 'file') throw new Error('এটা ফাইল নয়');
    editorFile = { path, sha: data.sha, isImage: isImagePath(path) };
    $('editor').classList.remove('hidden');
    $('editor-title').textContent = (editorFile.isImage ? '🖼️ ' : '📄 ') + path;
    showMsg($('editor-status'), '');
    const img = $('editor-image');
    if (editorFile.isImage && data.content) {
      const ext = path.split('.').pop().toLowerCase().replace('jpg', 'jpeg');
      img.src = `data:image/${ext};base64,` + data.content.replace(/\n/g, '');
      img.classList.remove('hidden');
      $('image-tools').classList.toggle('hidden', ext === 'svg' || ext === 'gif' || ext === 'ico');
      $('editor-content').value = '';
      $('editor-content').disabled = true;
      await setupImageCanvas(img.src);
    } else if (isProbablyTextPath(path) && data.content) {
      img.classList.add('hidden');
      $('image-tools').classList.add('hidden');
      $('editor-content').disabled = false;
      $('editor-content').value = b64ToText(data.content);
    } else {
      img.classList.add('hidden');
      $('image-tools').classList.add('hidden');
      $('editor-content').disabled = true;
      $('editor-content').value = '';
      showMsg($('editor-status'), 'এই ফাইলটা এখানে edit করা যাবে না (বড় বা binary ফাইল)। ZIP download করে দেখুন।', true);
    }
    fileStatus('');
    $('editor').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) {
    fileStatus('ফাইল খোলা যায়নি: ' + e.message, true);
  }
}
$('editor-close-btn').addEventListener('click', () => {
  $('editor').classList.add('hidden');
  editorFile = null; imageState = null;
});
$('editor-save-btn').addEventListener('click', () => withBusy('editor-save', $('editor-save-btn'), '⏳ Save হচ্ছে...', async () => {
  if (!selectedRepo || !editorFile || editorFile.isImage) return;
  try {
    const data = await gh(`/repos/${selectedRepo.full_name}/contents/${encPath(editorFile.path)}`, {
      method: 'PUT',
      body: {
        message: $('editor-message').value.trim() || 'Edit file via Bicchu ZIP Upload 🦂',
        content: textToB64($('editor-content').value),
        sha: editorFile.sha,
        branch: currentBranch(),
      },
    });
    editorFile.sha = data.content.sha;
    showMsg($('editor-status'), '✅ Save হয়ে গেছে।');
    loadFiles(); loadHistory();
  } catch (e) {
    showMsg($('editor-status'), 'Save হয়নি: ' + e.message, true);
  }
}));
// ছবি rotate/crop
function setupImageCanvas(src) {
  return new Promise(resolve => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext('2d').drawImage(image, 0, 0);
      imageState = { canvas, dirty: false };
      resolve();
    };
    image.onerror = () => { imageState = null; resolve(); };
    image.src = src;
  });
}
function refreshImagePreview() {
  if (imageState) $('editor-image').src = imageState.canvas.toDataURL('image/png');
}
$('img-rotate-btn').addEventListener('click', () => {
  if (!imageState) return;
  const src = imageState.canvas;
  const canvas = document.createElement('canvas');
  canvas.width = src.height; canvas.height = src.width;
  const ctx = canvas.getContext('2d');
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  imageState = { canvas, dirty: true };
  refreshImagePreview();
});
$('img-crop-btn').addEventListener('click', () => {
  if (!imageState) return;
  const src = imageState.canvas;
  const side = Math.min(src.width, src.height);
  const canvas = document.createElement('canvas');
  canvas.width = side; canvas.height = side;
  canvas.getContext('2d').drawImage(src, (src.width - side) / 2, (src.height - side) / 2, side, side, 0, 0, side, side);
  imageState = { canvas, dirty: true };
  refreshImagePreview();
});
$('img-save-btn').addEventListener('click', () => withBusy('img-save', $('img-save-btn'), '⏳ Save হচ্ছে...', async () => {
  if (!selectedRepo || !editorFile || !imageState) return;
  if (!imageState.dirty) return showMsg($('editor-status'), 'আগে ঘোরান বা crop করুন, তারপর save করুন।', true);
  try {
    const dataUrl = imageState.canvas.toDataURL('image/png');
    const data = await gh(`/repos/${selectedRepo.full_name}/contents/${encPath(editorFile.path)}`, {
      method: 'PUT',
      body: {
        message: 'Edit image via Bicchu ZIP Upload 🦂',
        content: dataUrl.split(',')[1],
        sha: editorFile.sha,
        branch: currentBranch(),
      },
    });
    editorFile.sha = data.content.sha;
    imageState.dirty = false;
    showMsg($('editor-status'), '✅ ছবি save হয়ে গেছে (PNG হিসেবে)।');
    loadFiles(); loadHistory();
  } catch (e) {
    showMsg($('editor-status'), 'ছবি save হয়নি: ' + e.message, true);
  }
}));
async function renameFile(path) {
  if (!selectedRepo) return;
  const item = currentFiles.find(f => f.path === path);
  if (!item) return;
  const newName = prompt('নতুন নাম / path দিন:', path);
  if (!newName || newName.trim() === path) return;
  const target = zipSanitizePath(newName.trim());
  if (!target) return fileStatus('নতুন path ঠিক নয়।', true);
  if (!await askConfirm('নাম বদলাবেন?', `"${path}" বদলে "${target}" হবে।`, 'নাম বদলান')) return;
  await withBusy('rename', null, null, async () => {
    try {
      await commitTree(selectedRepo.full_name, currentBranch(), [
        { path: target, sha: item.sha },
        { path, sha: null },
      ], `Rename ${path} to ${target} via Bicchu ZIP Upload 🦂`);
      fileStatus(`✅ নাম বদলে গেছে: ${target}`);
      if (editorFile && editorFile.path === path) $('editor').classList.add('hidden');
      loadFiles(); loadHistory();
    } catch (e) {
      fileStatus('নাম বদলানো যায়নি: ' + e.message, true);
    }
  });
}
async function deleteFiles(paths) {
  if (!selectedRepo || !paths.length) return;
  if (!await askConfirm('মুছে ফেলবেন?',
    `${paths.length}টা ফাইল মুছে যাবে:\n${paths.slice(0, 8).join('\n')}${paths.length > 8 ? '\n…' : ''}\nএকটাই commit-এ মুছবে, history থেকে ফেরত আনা যাবে।`,
    'মুছে ফেলুন')) return;
  await withBusy('delete', $('delete-selected-btn'), '⏳ মোছা হচ্ছে...', async () => {
    try {
      await commitTree(selectedRepo.full_name, currentBranch(),
        paths.map(path => ({ path, sha: null })),
        `Delete ${paths.length} file(s) via Bicchu ZIP Upload 🦂`);
      fileStatus(`✅ ${paths.length}টা ফাইল মোছা হয়ে গেছে।`);
      if (editorFile && paths.includes(editorFile.path)) $('editor').classList.add('hidden');
      loadFiles(); loadHistory();
    } catch (e) {
      fileStatus('মোছা যায়নি: ' + e.message, true);
    }
  });
}
$('delete-selected-btn').addEventListener('click', () => {
  const paths = [...document.querySelectorAll('.file-check:checked')].map(x => x.dataset.path);
  deleteFiles(paths);
});
async function createPath(isFolder) {
  if (!selectedRepo) return;
  const raw = $('new-file-path').value.trim();
  const clean = zipSanitizePath(raw);
  if (!clean) return fileStatus('আগে ঠিক path দিন, যেমন: commands/hello.js', true);
  const path = isFolder ? joinPath(clean, '.gitkeep') : clean;
  if (zipIsSensitive(path) &&
      !await askConfirm('সাবধানতার ফাইল', `"${path}"-এ token/cookie থাকতে পারে। তবু বানাবেন?`, 'তবু বানান')) return;
  await withBusy('create-path', isFolder ? $('create-folder-btn') : $('create-file-btn'), '⏳ বানানো হচ্ছে...', async () => {
    try {
      await gh(`/repos/${selectedRepo.full_name}/contents/${encPath(path)}`, {
        method: 'PUT',
        body: {
          message: `Create ${path} via Bicchu ZIP Upload 🦂`,
          content: textToB64(isFolder ? '' : $('new-file-content').value),
          branch: currentBranch(),
        },
      });
      fileStatus(`✅ তৈরি হয়ে গেছে: ${path}`);
      $('new-file-path').value = '';
      $('new-file-content').value = '';
      currentPath = parentPath(path);
      loadFiles(); loadHistory();
    } catch (e) {
      fileStatus('বানানো যায়নি: ' + e.message + (e.status === 422 ? ' (ফাইলটা হয়তো আগেই আছে)' : ''), true);
    }
  });
}
$('create-file-btn').addEventListener('click', () => createPath(false));
$('create-folder-btn').addEventListener('click', () => createPath(true));

// ---------- History ----------
async function loadHistory() {
  if (!selectedRepo) return;
  const repo = selectedRepo.full_name;
  const branch = currentBranch();
  $('commit-list').innerHTML = '<p class="muted">⏳ History আনা হচ্ছে...</p>';
  $('commit-detail').innerHTML = '';
  try {
    const commits = await gh(`/repos/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=30`);
    if (!commits.length) {
      $('commit-list').innerHTML = '<p class="muted">এখনো কোনো commit নেই।</p>';
      return;
    }
    $('commit-list').innerHTML = commits.map(c => `
      <button type="button" class="file-item commit-item" data-commit="${esc(c.sha)}">
        <span><span class="name">${esc((c.commit.message || '').split('\n')[0])}</span><br>
        <span class="meta">${esc(c.commit.author && c.commit.author.name || '')} · ${new Date(c.commit.author && c.commit.author.date || Date.now()).toLocaleString('bn-BD')} · ${esc(c.sha.slice(0, 7))}</span></span>
      </button>`).join('');
    showMsg($('history-status'), '');
  } catch (e) {
    $('commit-list').innerHTML = '';
    showMsg($('history-status'), e.status === 409 || e.status === 404
      ? 'এখনো কোনো commit নেই।'
      : 'History আনা যায়নি: ' + e.message, e.status !== 409 && e.status !== 404);
  }
}
$('history-refresh-btn').addEventListener('click', loadHistory);
$('commit-list').addEventListener('click', async e => {
  const item = e.target.closest('[data-commit]');
  if (!item || !selectedRepo) return;
  const repo = selectedRepo.full_name;
  $('commit-detail').innerHTML = '<p class="muted">⏳ Commit-এর বিস্তারিত আনা হচ্ছে...</p>';
  try {
    const c = await gh(`/repos/${repo}/commits/${item.dataset.commit}`);
    const files = c.files || [];
    $('commit-detail').innerHTML = `
      <div class="preview">
        <strong>${esc((c.commit.message || '').split('\n')[0])}</strong><br>
        <span class="muted small">${files.length}টা ফাইল বদলেছে · +${c.stats ? c.stats.additions : 0} / -${c.stats ? c.stats.deletions : 0} লাইন ·
        <a href="https://github.com/${esc(repo)}/commit/${esc(c.sha)}" target="_blank" rel="noopener">GitHub-এ দেখুন</a></span>
        ${files.map(f => `
          <details class="diff-file">
            <summary>${f.status === 'added' ? '➕' : f.status === 'removed' ? '➖' : '✏️'} ${esc(f.filename)}
              <span class="muted small">+${f.additions} -${f.deletions}</span></summary>
            ${f.patch ? `<pre class="diff">${esc(f.patch.slice(0, 6000))}${f.patch.length > 6000 ? '\n… (বাকিটা GitHub-এ দেখুন)' : ''}</pre>`
              : '<p class="muted small">Diff দেখানো যাচ্ছে না (binary বা বড় ফাইল)।</p>'}
          </details>`).join('')}
      </div>`;
  } catch (err) {
    $('commit-detail').innerHTML = `<p class="msg err">বিস্তারিত আনা যায়নি: ${esc(err.message)}</p>`;
  }
});

// ---------- Branches ----------
async function loadBranches() {
  if (!selectedRepo) return;
  const repo = selectedRepo;
  branches = [];
  try {
    branches = await gh(`/repos/${repo.full_name}/branches?per_page=100`);
  } catch { /* খালি repo */ }
  const names = branches.length ? branches.map(b => b.name) : [repo.default_branch || 'main'];
  const keep = names.includes($('branch-select').value) ? $('branch-select').value : (repo.default_branch || names[0]);
  $('branch-select').innerHTML = names.map(n =>
    `<option${n === keep ? ' selected' : ''}>${esc(n)}</option>`).join('');
  renderBranchList();
}
function renderBranchList() {
  const cur = currentBranch();
  $('branch-list').innerHTML = (branches.length ? branches : [{ name: cur }]).map(b => `
    <div class="file-item">
      <button type="button" class="file-main" data-branch="${esc(b.name)}">
        <span class="name">🌿 ${esc(b.name)}${b.name === cur ? ' ✅ বর্তমান' : ''}${selectedRepo && b.name === selectedRepo.default_branch ? ' (default)' : ''}</span>
      </button>
      ${selectedRepo && b.name !== selectedRepo.default_branch && b.name !== cur
        ? `<button type="button" class="btn danger small" data-delete-branch="${esc(b.name)}">🗑</button>` : ''}
    </div>`).join('');
  $('merge-branch-select').innerHTML = (branches.length ? branches : [])
    .filter(b => b.name !== cur)
    .map(b => `<option>${esc(b.name)}</option>`).join('') ||
    '<option value="">Merge করার মতো অন্য branch নেই</option>';
}
$('branch-list').addEventListener('click', async e => {
  const del = e.target.closest('[data-delete-branch]');
  if (del && selectedRepo) {
    const name = del.dataset.deleteBranch;
    if (!await askConfirm('Branch মুছবেন?', `"${name}" branch মুছে যাবে। ওই branch-এর commit অন্য branch-এ না থাকলে হারাতে পারে।`, 'মুছে ফেলুন')) return;
    try {
      await gh(`/repos/${selectedRepo.full_name}/git/refs/heads/${encodeURIComponent(name)}`, { method: 'DELETE' });
      showMsg($('branch-status'), `✅ Branch মোছা হয়ে গেছে: ${name}`);
      loadBranches();
    } catch (err) {
      showMsg($('branch-status'), 'Branch মোছা যায়নি: ' + err.message, true);
    }
    return;
  }
  const item = e.target.closest('[data-branch]');
  if (item) {
    $('branch-select').value = item.dataset.branch;
    $('branch-select').dispatchEvent(new Event('change'));
    showMsg($('branch-status'), `🌿 এখন branch: ${item.dataset.branch}`);
  }
});
$('create-branch-btn').addEventListener('click', () => withBusy('create-branch', $('create-branch-btn'), '⏳ বানানো হচ্ছে...', async () => {
  if (!selectedRepo) return;
  const name = $('new-branch-name').value.trim();
  if (!validBranchName(name)) {
    showMsg($('branch-status'), 'Branch-এর নাম ঠিক নয়। English অক্ষর, সংখ্যা, - _ / . চলবে।', true);
    return;
  }
  try {
    const repo = selectedRepo.full_name;
    const ref = await gh(`/repos/${repo}/git/ref/heads/${encodeURIComponent(currentBranch())}`);
    await gh(`/repos/${repo}/git/refs`, {
      method: 'POST', body: { ref: `refs/heads/${name}`, sha: ref.object.sha },
    });
    showMsg($('branch-status'), `✅ Branch তৈরি: ${name}`);
    $('new-branch-name').value = '';
    await loadBranches();
    $('branch-select').value = name;
    $('branch-select').dispatchEvent(new Event('change'));
  } catch (e) {
    showMsg($('branch-status'), 'Branch বানানো যায়নি: ' + e.message +
      (e.status === 422 ? ' (নামটা হয়তো আগেই আছে, বা repo খালি)' : ''), true);
  }
}));
$('merge-branch-btn').addEventListener('click', () => withBusy('merge', $('merge-branch-btn'), '⏳ Merge হচ্ছে...', async () => {
  if (!selectedRepo) return;
  const head = $('merge-branch-select').value;
  const base = currentBranch();
  if (!head) return showMsg($('branch-status'), 'Merge করার মতো অন্য branch নেই।', true);
  if (!await askConfirm('Merge করবেন?', `"${head}" branch-এর কাজ "${base}" branch-এ আসবে।`, 'Merge করুন')) return;
  try {
    const result = await gh(`/repos/${selectedRepo.full_name}/merges`, {
      method: 'POST',
      body: { base, head, commit_message: `Merge ${head} into ${base} via Bicchu ZIP Upload 🦂` },
    });
    showMsg($('branch-status'), result
      ? `✅ Merge হয়ে গেছে: ${head} → ${base}`
      : '✅ আগেই merge করা ছিল, নতুন কিছু নেই।');
    loadFiles(); loadHistory();
  } catch (e) {
    showMsg($('branch-status'), e.status === 409
      ? '⚠️ Merge conflict — দুই branch-এ একই জায়গা বদলেছে। GitHub website-এ গিয়ে ঠিক করতে হবে।'
      : 'Merge হয়নি: ' + e.message, true);
  }
}));

// ---------- আরও: download / star / fork / issue / collaborator ----------
function moreStatus(text, isError) { showMsg($('more-status'), text, isError); }
$('download-zip-btn').addEventListener('click', () => withBusy('download', $('download-zip-btn'), '⏳ Download হচ্ছে...', async () => {
  if (!selectedRepo) return;
  try {
    const repo = selectedRepo.full_name;
    const branch = currentBranch();
    const res = await gh(`/repos/${repo}/zipball/${encodeURIComponent(branch)}`, { raw: true });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${repo.split('/')[1]}-${branch}.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    moreStatus('✅ ZIP download শুরু হয়েছে।');
  } catch (e) {
    moreStatus('Download হয়নি: ' + e.message, true);
  }
}));
$('star-btn').addEventListener('click', () => withBusy('star', $('star-btn'), '⏳', async () => {
  if (!selectedRepo) return;
  const repo = selectedRepo.full_name;
  try {
    let starred = true;
    try { await gh(`/user/starred/${repo}`); } catch (e) { if (e.status === 404) starred = false; else throw e; }
    await gh(`/user/starred/${repo}`, { method: starred ? 'DELETE' : 'PUT' });
    $('star-btn').textContent = starred ? '⭐ Star দিন' : '⭐ Star দেওয়া আছে';
    moreStatus(starred ? 'Star তুলে নেওয়া হয়েছে।' : `✅ Star দেওয়া হয়েছে: ${repo}`);
  } catch (e) {
    moreStatus('Star হয়নি: ' + e.message, true);
  }
}));
$('fork-btn').addEventListener('click', () => withBusy('fork', $('fork-btn'), '⏳ Fork হচ্ছে...', async () => {
  const target = $('fork-target').value.trim() || (selectedRepo && selectedRepo.full_name) || '';
  if (!/^[^/\s]+\/[^/\s]+$/.test(target)) {
    return moreStatus('Fork করতে owner/name লিখুন, যেমন: milontgbot/BD-BOT-TEAM', true);
  }
  if (!await askConfirm('Fork করবেন?', `"${target}"-এর একটা copy আপনার account-এ আসবে।`, 'Fork করুন')) return;
  try {
    const fork = await gh(`/repos/${target}/forks`, { method: 'POST', body: {} });
    moreStatus(`✅ Fork তৈরি হচ্ছে: ${fork.full_name} — একটু পর 🔄 refresh চাপলেই repo list-এ আসবে।`);
  } catch (e) {
    moreStatus('Fork হয়নি: ' + e.message, true);
  }
}));
$('create-issue-btn').addEventListener('click', () => withBusy('issue', $('create-issue-btn'), '⏳ খোলা হচ্ছে...', async () => {
  if (!selectedRepo) return;
  const title = $('issue-title').value.trim();
  if (!title) return moreStatus('Issue-র title লিখুন।', true);
  try {
    const issue = await gh(`/repos/${selectedRepo.full_name}/issues`, {
      method: 'POST', body: { title, body: $('issue-body').value.trim() },
    });
    moreStatus(`✅ Issue খোলা হয়েছে: #${issue.number} — ${issue.html_url}`);
    $('issue-title').value = '';
    $('issue-body').value = '';
  } catch (e) {
    moreStatus('Issue খোলা যায়নি: ' + e.message, true);
  }
}));
$('add-collab-btn').addEventListener('click', () => withBusy('collab', $('add-collab-btn'), '⏳ যোগ হচ্ছে...', async () => {
  if (!selectedRepo) return;
  const user = $('collab-user').value.trim().replace(/^@/, '');
  if (!/^[A-Za-z0-9-]+$/.test(user)) return moreStatus('ঠিক GitHub username লিখুন।', true);
  const permission = $('collab-permission').value;
  if (!await askConfirm('Collaborator যোগ করবেন?',
    `"${user}" এই repo-তে ${permission} permission পাবে।`, 'যোগ করুন')) return;
  try {
    await gh(`/repos/${selectedRepo.full_name}/collaborators/${encodeURIComponent(user)}`, {
      method: 'PUT', body: { permission },
    });
    moreStatus(`✅ "${user}"-কে যোগ করা হয়েছে (${permission})। তাঁকে GitHub-এ invitation accept করতে হবে।`);
    $('collab-user').value = '';
  } catch (e) {
    moreStatus('যোগ করা যায়নি: ' + e.message, true);
  }
}));

// ---------- Start ----------
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* offline cache না হলেও site চলবে */ });
}
(async () => {
  const saved = localStorage.getItem(TOKEN_KEY);
  if (saved) await login(saved, { silent: true });
})();

/* ===== v3: হালকা code-rain + typing headline (নিজের code) ===== */
(function () {
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var line = document.getElementById('typing-line');
  if (line && !reduced) {
    var phrases = ['$ bicchu zip --upload', '> ফোন থেকেই repo manage_', '// token শুধু GitHub-এ যায়'];
    var pi = 0, ci = 0, del = false;
    (function tick() {
      var w = phrases[pi];
      ci += del ? -1 : 1;
      line.textContent = w.slice(0, ci);
      var wait = del ? 28 : 62;
      if (!del && ci === w.length) { del = true; wait = 1500; }
      else if (del && ci === 0) { del = false; pi = (pi + 1) % phrases.length; wait = 320; }
      setTimeout(tick, wait);
    })();
  } else if (line) { line.textContent = '$ bicchu zip --upload'; }

  var cv = document.getElementById('code-rain');
  if (!cv || reduced) return;
  var ctx = cv.getContext('2d'), drops = [], glyphs = '01{}<>/;=$#🦂'.split('');
  function size() {
    cv.width = window.innerWidth; cv.height = window.innerHeight;
    var cols = Math.floor(cv.width / 22);
    drops = Array.from({ length: cols }, function () { return Math.random() * -40; });
  }
  size(); window.addEventListener('resize', size);
  setInterval(function () {
    if (document.hidden) return;
    ctx.fillStyle = 'rgba(4,8,26,.14)'; ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = '#2f7bff'; ctx.font = '15px monospace';
    drops.forEach(function (y, i) {
      ctx.fillText(glyphs[Math.random() * glyphs.length | 0], i * 22, y * 22);
      drops[i] = (y * 22 > cv.height && Math.random() > .976) ? 0 : y + 1;
    });
  }, 66);
})();
