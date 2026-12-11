// Reproduces "the admin page flashes when I come back to the tab" (follow-up round, task 0).
// Run from backend-tests:  node fe/probe-return.mjs            (the admin.html in the repo)
//                          ADMIN_HTML=/path/to/old/admin.html node fe/probe-return.mjs   (any other copy, e.g. git show HEAD~1:admin.html)
// It opens Content, then plays "the tab comes back after N seconds" several times and prints, per return: requests made
// (API and downloaded question files), page re-renders, and how many re-renders used the fade-and-rise entrance animation.
import * as H from './harness.mjs';
const { BASE, JSDOM, fs, path, sleep, sql, tmp, token, until } = H;

await H.ready();
try {
  const html = fs.readFileSync(process.env.ADMIN_HTML || path.join(tmp, 'admin.html'), 'utf8');
  const mod = /<script type="module">([\s\S]*?)<\/script>/.exec(html)[1].replace(/^import\('\.\/assets\/js\/auth\.js'\).*$/m, '');
  sql(`INSERT OR IGNORE INTO users (uid, created_at, last_seen) VALUES ('admin1', ${Date.now()}, ${Date.now()})`);
  const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: BASE + '/admin.html#content', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window; w.fetch = (u, i) => fetch(new URL(u, BASE).href, i); w.scrollTo = () => {};
  w.eval("window.Sync = { attachAuth: function (p) { window.__prov = p; p.onChange(function (u) { window.__onUser && window.__onUser(u); }); } };");
  w.eval(mod);
  w.Sync.attachAuth({ onChange: (cb) => cb({ uid: 'admin1' }), getToken: async () => token('admin1'), signOut: async () => {}, signInGoogle: async () => {}, signInEmail: async () => {} });
  await until(() => w.document.querySelector('.rc-nav'), 8000);
  await sleep(4000);   // Content loads its configuration and every question file once
  const log = [], orig = w.fetch; w.fetch = (u, i) => { log.push(String(u)); return orig(u, i); };
  let renders = 0, animated = 0;
  new w.MutationObserver((ml) => ml.forEach((m) => m.addedNodes.forEach((n) => { renders++; if (n.classList && n.classList.contains('page-enter')) animated++; }))).observe(w.document.getElementById('pane'), { childList: true });
  w.eval('window.__off = 0; (function () { var n = Date.now; Date.now = function () { return n() + window.__off; }; })();');
  w.eval("window.setInterval = function () { throw new Error('setInterval used'); }");
  const comeBack = async (secondsAway) => {
    w.__off += secondsAway * 1000;
    log.length = 0; renders = 0; animated = 0;
    w.document.dispatchEvent(new w.Event('visibilitychange'));
    await sleep(4000);
    const api = log.filter((u) => u.includes('/api/')).length, files = log.filter((u) => /\/data\//.test(u) || /^data\//.test(u)).length;
    console.log(`return after ${String(secondsAway).padStart(4)} s: ${api} API request(s), ${files} question-file download(s), ${renders} page re-render(s), ${animated} with the entrance animation`);
  };
  console.log('(page: ' + (process.env.ADMIN_HTML || 'admin.html in the repo') + ')');
  await comeBack(20); await comeBack(20); await comeBack(20);
  await comeBack(400);
  await comeBack(20);
  w.close();
} catch (e) { H.crash(e); } finally { await H.finish(); }
