// PWA round: manifest, icons, head tags, and proof that the favicon links did not change. No dependencies: node pwa.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateRepo } from '../scripts/validate-config.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const check = (name, ok) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + name); };
const read = (f) => fs.readFileSync(path.join(repo, f), 'utf8');
const html = read('index.html'), m = JSON.parse(read('manifest.webmanifest'));

// Snapshot of the icon links as they were before this round (byte for byte, including order and indentation)
const FAVICONS = `  <link rel="icon" type="image/png" sizes="32x32" href="assets/images/favicon-32.png" />
  <link rel="icon" type="image/png" sizes="64x64" href="assets/images/favicon.png" />
  <link rel="icon" type="image/png" sizes="192x192" href="assets/images/favicon-192.png" />
  <link rel="apple-touch-icon" href="assets/images/apple-touch-icon.png" />
`;
check('favicon and apple-touch-icon links are byte-identical', html.replace(/\r\n/g, '\n').includes(FAVICONS));
check('there are no other icon links', (html.match(/<link rel="(icon|shortcut icon|apple-touch-icon)"/g) || []).length === 4);
check('index.html links the manifest once', (html.match(/<link rel="manifest" href="\/manifest\.webmanifest" \/>/g) || []).length === 1);
check('admin.html and auth-action.html do not link it', !/rel="manifest"/.test(read('admin.html') + read('auth-action.html')));
check('standalone; id, start_url and scope are "/" with no ?cloud', m.display === 'standalone' && m.id === '/' && m.start_url === '/' && m.scope === '/');
check('name and short_name are Recall', m.name === 'Recall' && m.short_name === 'Recall');
const css = read('assets/css/styles.css');
check('manifest colours are the light --bg token', m.theme_color === m.background_color && new RegExp('--bg:\\s+' + m.theme_color).test(css));
check('head script and theme toggle use both --bg values', [html, read('assets/js/app.js')].every((s) => s.includes("'#0c1117' : '#f0f4f9'")) && /--bg:\s+#0c1117/.test(css));
const by = (p) => m.icons.filter((i) => i.purpose === p).map((i) => i.sizes).sort().join();
check('maskable and any are separate entries at 192 and 512', by('any') === '192x192,512x512' && by('maskable') === '192x192,512x512' && m.icons.length === 4);
for (const i of m.icons) {
  const b = fs.readFileSync(path.join(repo, i.src));
  check(i.src + ' is a ' + i.sizes + ' PNG', b.toString('ascii', 1, 4) === 'PNG' && b.readUInt32BE(16) + 'x' + b.readUInt32BE(20) === i.sizes);
  if (i.purpose === 'maskable') check(i.src + ' has no alpha channel (full bleed)', b[25] === 2);
}
check('any-192 is the current favicon-192 art', fs.readFileSync(path.join(repo, 'icons/icon-any-192-v1.png')).equals(fs.readFileSync(path.join(repo, 'assets/images/favicon-192.png'))));
check('the manifest never points at the original logo or uses spaces', !/Offical| /.test(m.icons.map((i) => i.src).join()));

// Validator: a broken manifest is a warning, never an error
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwa-'));
for (const d of ['config', 'data', 'icons']) fs.cpSync(path.join(repo, d), path.join(tmp, d), { recursive: true });
fs.copyFileSync(path.join(repo, 'index.html'), path.join(tmp, 'index.html'));
const run = (text) => { const f = path.join(tmp, 'manifest.webmanifest'); if (text === null) fs.rmSync(f, { force: true }); else fs.writeFileSync(f, text); const r = validateRepo(tmp); return { e: r.errors.length, w: r.warnings.filter((x) => x.file === 'manifest.webmanifest').length }; };
const is = (r, warns) => r.e === 0 && (warns ? r.w > 0 : r.w === 0);
check('validator: good manifest, no warning', is(run(JSON.stringify(m)), false));
check('validator: cut-off JSON warns, no error', is(run('{ "name": '), true));
check('validator: missing manifest warns, no error', is(run(null), true));
check('validator: missing icon file warns, no error', is(run(JSON.stringify({ ...m, icons: [{ src: '/icons/no.png' }] })), true));
check('watchdog reports the manifest as warn at most', /res\('manifest', 'warn'/.test(read('scripts/watchdog.mjs')) && !/res\('manifest', 'fail'/.test(read('scripts/watchdog.mjs')));
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
