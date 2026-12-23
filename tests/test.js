'use strict';
/* বিচ্ছু ZIP Upload — pure logic + static + mock flow test (আসল repo-তে কিছু নয়) */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.join(__dirname, '..');
const appJs = fs.readFileSync(path.join(root, 'assets/app.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const styleCss = fs.readFileSync(path.join(root, 'assets/style.css'), 'utf8');
const swJs = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));

const pure = appJs.match(/\/\* ZIP-PURE-START \*\/([\s\S]*?)\/\* ZIP-PURE-END \*\//)[1];
const P = new Function(pure + `; return { zipSanitizePath, zipIsIgnored, zipIsSensitive, zipPlan,
  zipFormatBytes, repoStats, languageCounts, filterRepos, parentPath, joinPath,
  isImagePath, isProbablyTextPath, validBranchName };`)();

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log('✅', name); };

t('path traversal আটকায়', () => {
  assert.strictEqual(P.zipSanitizePath('../evil.js'), null);
  assert.strictEqual(P.zipSanitizePath('a/../../evil.js'), null);
  assert.strictEqual(P.zipSanitizePath('/abs/path.js'), 'abs/path.js');
  assert.strictEqual(P.zipSanitizePath('C:\\bot\\index.js'), 'bot/index.js');
});
t('ignore list', () => {
  assert.ok(P.zipIsIgnored('node_modules/x/index.js'));
  assert.ok(P.zipIsIgnored('.git/config'));
  assert.ok(P.zipIsIgnored('__MACOSX/._file'));
  assert.ok(P.zipIsIgnored('folder/.DS_Store'));
  assert.ok(!P.zipIsIgnored('src/index.js'));
});
t('sensitive detect', () => {
  for (const p of ['config.json', '.env', '.env.local', 'account.txt', 'cookie.json', 'token.txt', 'key.pem', 'id_rsa']) {
    assert.ok(P.zipIsSensitive(p), p);
  }
  assert.ok(!P.zipIsSensitive('config.example.json'));
  assert.ok(!P.zipIsSensitive('.env.example'));
  assert.ok(!P.zipIsSensitive('index.js'));
});
t('plan: flatten + sensitive default বাদ + dedupe', () => {
  const plan = P.zipPlan([
    { path: 'my-bot/index.js', size: 100 },
    { path: 'my-bot/config.json', size: 50 },
    { path: 'my-bot/node_modules/x.js', size: 10 },
    { path: 'my-bot/index.js', size: 120 },
    { path: '../evil.js', size: 1 },
  ], { flatten: true, includeSensitive: false });
  assert.strictEqual(plan.flattened, 'my-bot');
  assert.deepStrictEqual(plan.files.map(f => f.path), ['index.js']);
  assert.strictEqual(plan.files[0].size, 120);
  assert.deepStrictEqual(plan.sensitive, ['config.json']);
  assert.strictEqual(plan.rejected.length, 1);
});
t('plan: sensitive তুলতে চাইলে ওঠে + target folder', () => {
  const plan = P.zipPlan([{ path: 'config.json', size: 10 }, { path: 'a.js', size: 5 }],
    { includeSensitive: true, targetFolder: 'src/bot' });
  assert.deepStrictEqual(plan.files.map(f => f.path), ['src/bot/a.js', 'src/bot/config.json']);
});
t('size format', () => {
  assert.strictEqual(P.zipFormatBytes(0), '0 KB');
  assert.strictEqual(P.zipFormatBytes(2048), '2 KB');
  assert.strictEqual(P.zipFormatBytes(5 * 1024 * 1024), '5.0 MB');
});
t('dashboard stats + language counts', () => {
  const list = [
    { full_name: 'a/x', private: true, language: 'JavaScript', stargazers_count: 3, forks_count: 1 },
    { full_name: 'a/y', private: false, language: 'JavaScript', stargazers_count: 2, forks_count: 0 },
    { full_name: 'a/z', private: false, language: 'Python', stargazers_count: 0, forks_count: 4 },
  ];
  assert.deepStrictEqual(P.repoStats(list), { total: 3, private: 1, public: 2, stars: 5, forks: 5 });
  assert.deepStrictEqual(P.languageCounts(list), [['JavaScript', 2], ['Python', 1]]);
});
t('repo filter: search + language + pin আগে + sort', () => {
  const list = [
    { full_name: 'me/alpha', language: 'JavaScript', stargazers_count: 1, pushed_at: '2026-01-01' },
    { full_name: 'me/beta', language: 'Python', stargazers_count: 9, pushed_at: '2026-02-01' },
    { full_name: 'me/alphabet', language: 'JavaScript', stargazers_count: 5, pushed_at: '2026-03-01' },
  ];
  assert.deepStrictEqual(
    P.filterRepos(list, { query: 'alpha', language: 'JavaScript', sort: 'stars' }).map(r => r.full_name),
    ['me/alphabet', 'me/alpha']);
  assert.strictEqual(
    P.filterRepos(list, { sort: 'updated', pinned: new Set(['me/alpha']) })[0].full_name, 'me/alpha');
});
t('path helpers + file type + branch name', () => {
  assert.strictEqual(P.parentPath('a/b/c.js'), 'a/b');
  assert.strictEqual(P.parentPath('c.js'), '');
  assert.strictEqual(P.joinPath('a/b', 'c.js'), 'a/b/c.js');
  assert.strictEqual(P.joinPath('', 'c.js'), 'c.js');
  assert.ok(P.isImagePath('x/photo.PNG'));
  assert.ok(!P.isImagePath('x/index.js'));
  assert.ok(P.isProbablyTextPath('x/index.js'));
  assert.ok(!P.isProbablyTextPath('x/photo.png'));
  assert.ok(P.validBranchName('fix-login/v2'));
  assert.ok(!P.validBranchName('../evil'));
  assert.ok(!P.validBranchName('bad..name'));
});
t('static: brand, dashboard, tabs, সব feature UI', () => {
  for (const s of ['বিচ্ছু ZIP Upload', '𝕸𝖎𝖑𝖔𝖓', 'stats', 'lang-filter', 'repo-sort',
    'tab-upload', 'tab-files', 'tab-history', 'tab-branches', 'tab-more',
    'plain-files', 'folder-files', 'file-list', 'editor', 'commit-list',
    'new-branch-name', 'merge-branch-select', 'download-zip-btn', 'star-btn',
    'fork-btn', 'issue-title', 'collab-user', 'confirm-overlay', 'offline-banner']) {
    assert.ok(indexHtml.includes(s), s);
  }
});
t('static: API feature গুলো আছে', () => {
  for (const s of ['/git/blobs', '/git/trees', '/git/commits', 'base_tree',
    '/contents/', '/commits?sha=', '/branches?per_page=100', '/merges',
    '/zipball/', '/user/starred/', '/forks', '/issues', '/collaborators/',
    'gitBlobSha', 'existingBlobMap', 'REPOS_CACHE_KEY', 'PINS_KEY',
    'img-rotate-btn', 'img-crop-btn', 'delete-selected-btn', 'cdnjs.cloudflare.com']) {
    assert.ok(appJs.includes(s), s);
  }
});
t('static: deep-blue animated UI + সবুজ প্রধান বাটন', () => {
  for (const s of ['--bg:#04081a', '--red:#2f7bff', '--green:#22c55e', '.btn.primary', '.tab.active', '.chip.active', '#code-rain', '.hero-ring', '.typing']) {
    assert.ok(styleCss.includes(s), s);
  }
});
t('static: token শুধু api.github.com, অন্য server নয়', () => {
  const hosts = [...appJs.matchAll(/https:\/\/([a-z0-9.-]+)/gi)].map(m => m[1]);
  const allowed = new Set(['api.github.com', 'github.com', 'cdnjs.cloudflare.com', 'cdn.jsdelivr.net']);
  for (const h of hosts) assert.ok(allowed.has(h), 'অচেনা host: ' + h);
  assert.ok(!appJs.includes('hakarjuwel') && !appJs.includes('mr-juwel'), 'অন্যের server থাকা যাবে না');
});
t('PWA: manifest + service worker, API cache নয়', () => {
  assert.strictEqual(manifest.short_name, 'বিচ্ছু ZIP');
  assert.ok(swJs.includes('bicchu-zip-v2'));
  assert.ok(swJs.includes('url.origin !== self.location.origin'));
});
t('mock flow: এক commit-এ upload/delete ক্রম ঠিক', () => {
  // commitTree-এর ধাপগুলো source-এ ঠিক ক্রমে আছে কিনা
  const body = appJs.slice(appJs.indexOf('async function commitTree'));
  const order = ['/git/ref/heads/', '/git/commits/', '/git/trees', '/git/commits', '/git/refs'];
  let last = -1;
  for (const step of order) {
    const idx = body.indexOf(step, last + 1);
    assert.ok(idx > last, step + ' ক্রমে নেই');
    last = idx;
  }
  assert.ok(appJs.includes("paths.map(path => ({ path, sha: null }))"), 'multi-delete এক commit');
  assert.ok(appJs.includes('existing.get(file.path) === sha'), 'একই ফাইল skip');
  assert.ok(appJs.includes('attempt <= 3'), 'fail হলে আবার চেষ্টা');
});

console.log(`\nসব test পাস: ${passed}/${passed}`);
