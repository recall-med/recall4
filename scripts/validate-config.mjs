// Checks every setting file and every question file of the site. Dependency-free (Node 18 or newer, no npm install).
//
// Use as the Cloudflare Pages BUILD COMMAND:   node scripts/validate-config.mjs
// If anything is wrong the script exits with a failure, the build fails, and Cloudflare keeps the previous deployment live:
// students never get the broken file. Edits made on GitHub's website are covered too, because every push is built.
//
//   node scripts/validate-config.mjs              check the repository this script lives in
//   node scripts/validate-config.mjs --root DIR   check another folder (the tests do this)
//
// The rules live in functions/_lib/schema.mjs, the same file the admin endpoints use before they commit a change, so the admin
// and this check cannot disagree. ESCAPE HATCH if this script itself ever blocks a deploy that must go out: in Cloudflare
// Pages > Settings > Builds > Build configuration, clear the Build command and save (BACKEND_GUIDE 5o).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { syncConfigErrors, modulesConfigErrors, questionFileErrors, topicFiles, correctionsErrors } from '../functions/_lib/schema.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const parse = (text) => JSON.parse(text.replace(/^\uFEFF/, ''));   // a byte-order mark is harmless to browsers, so it is not an error

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (e.name.toLowerCase().endsWith('.json')) out.push(p);
  }
  return out.sort();
}

// Install manifest (PWA). WARNINGS ONLY: a manifest typo must never block a deploy. Never throws.
export function manifestWarnings(root) {
  const out = [], file = 'manifest.webmanifest';
  try {
    const at = (f) => path.join(root, f);
    if (!fs.existsSync(at(file))) {
      if (fs.existsSync(at('index.html')) && fs.readFileSync(at('index.html'), 'utf8').includes(file)) out.push({ file, msg: 'is linked from index.html but does not exist' });
      return out;
    }
    let m; try { m = parse(fs.readFileSync(at(file), 'utf8')); } catch (e) { out.push({ file, msg: 'is not valid JSON, so the app cannot be installed' }); return out; }
    for (const k of ['name', 'start_url', 'display']) if (!m || !m[k]) out.push({ file, msg: 'has no "' + k + '"' });
    const icons = m && Array.isArray(m.icons) ? m.icons : [];
    if (!icons.length) out.push({ file, msg: 'has no icons' });
    for (const i of icons) {
      const src = String((i && i.src) || '').replace(/^\//, '');
      if (!src || !fs.existsSync(at(src))) out.push({ file, msg: 'icon is missing: ' + (src || '(no src)') });
    }
  } catch (e) { out.push({ file, msg: 'could not be checked (' + String((e && e.message) || e).slice(0, 90) + ')' }); }
  return out;
}

// Returns { errors: [{ file, msg }], warnings: [{ file, msg }], checked: { config, data } }. Never throws.
export function validateRepo(root) {
  const errors = [], warnings = [];
  const rel = (p) => path.relative(root, p).split(path.sep).join('/');
  const err = (file, msg) => errors.push({ file, msg }), warn = (file, msg) => warnings.push({ file, msg });
  const docs = {};
  const read = (p) => {
    const f = rel(p);
    try { return { f, doc: parse(fs.readFileSync(p, 'utf8')) }; }
    catch (e) { err(f, e instanceof SyntaxError ? 'is not valid JSON (' + String(e.message).slice(0, 90) + '). It may be cut off or have a missing comma or quote.' : 'could not be read (' + String(e.message).slice(0, 90) + ')'); return null; }
  };
  const guard = (f, fn) => { try { fn(); } catch (e) { err(f, 'could not be checked (' + String((e && e.message) || e).slice(0, 90) + ')'); } };

  const cfgDir = path.join(root, 'config');
  for (const need of ['sync-config.json', 'modules.json']) if (!fs.existsSync(path.join(cfgDir, need))) err('config/' + need, 'is missing');
  const cfgFiles = fs.existsSync(cfgDir) ? fs.readdirSync(cfgDir).filter((n) => n.toLowerCase().endsWith('.json')).sort().map((n) => path.join(cfgDir, n)) : [];
  for (const p of cfgFiles) {
    const r = read(p); if (!r) continue;
    docs[r.f] = r.doc;
    if (r.f === 'config/sync-config.json') guard(r.f, () => { for (const m of syncConfigErrors(r.doc)) err(r.f, m); });
    if (r.f === 'config/corrections.json') guard(r.f, () => { for (const m of correctionsErrors(r.doc)) err(r.f, m); });
    if (r.f === 'config/modules.json') guard(r.f, () => { for (const m of modulesConfigErrors(r.doc)) err(r.f, m); });
  }

  const dataFiles = walk(path.join(root, 'data'));
  const seen = new Set();
  for (const p of dataFiles) {
    const r = read(p); if (!r) continue;
    seen.add(r.f);
    guard(r.f, () => { const q = questionFileErrors(r.doc); for (const m of q.errors) err(r.f, m); for (const m of q.warnings) warn(r.f, m); });
  }

  // Every topic that modules.json lists must have its question file; a file nothing lists is only a warning.
  const modules = docs['config/modules.json'];
  if (modules && !errors.some((x) => x.file === 'config/modules.json')) {
    const listed = new Set();
    for (const t of topicFiles(modules)) {
      listed.add(t.path);
      if (!seen.has(t.path) && !errors.some((x) => x.file === t.path)) (t.hidden ? warn : err)(t.path, 'is listed in config/modules.json as "' + t.label + '" but the file does not exist');
    }
    for (const f of seen) if (!listed.has(f)) warn(f, 'is not listed in config/modules.json, so students cannot see it');
  }
  warnings.unshift(...manifestWarnings(root));
  return { errors, warnings, checked: { config: cfgFiles.length, data: dataFiles.length } };
}

function main() {
  const i = process.argv.indexOf('--root');
  const root = path.resolve(i > -1 && process.argv[i + 1] ? process.argv[i + 1] : path.join(here, '..'));
  const r = validateRepo(root);
  const show = (x) => '  - ' + x.file + ': ' + x.msg;
  if (r.warnings.length) { console.log('Warnings (these do not stop the build):'); r.warnings.slice(0, 20).forEach((x) => console.log(show(x))); if (r.warnings.length > 20) console.log('  ... and ' + (r.warnings.length - 20) + ' more'); }
  if (r.errors.length) {
    console.error('\nvalidate-config: FAILED. ' + r.errors.length + ' problem' + (r.errors.length === 1 ? '' : 's') + ' found:');
    r.errors.slice(0, 40).forEach((x) => console.error(show(x)));
    if (r.errors.length > 40) console.error('  ... and ' + (r.errors.length - 40) + ' more');
    console.error('\nThis build is stopped on purpose. The previous deployment stays live, so students are not affected.\nFix the file(s) above (on GitHub: open the file, edit, commit) and the next build will go through.\nEmergency only: clearing the Build command in Cloudflare Pages settings turns this check off (BACKEND_GUIDE 5o).');
    process.exit(1);
  }
  console.log('validate-config: OK. ' + r.checked.config + ' config file(s) and ' + r.checked.data + ' question file(s) checked' + (r.warnings.length ? ', ' + r.warnings.length + ' warning(s)' : '') + '.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
