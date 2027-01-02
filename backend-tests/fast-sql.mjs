// Test speed-up, loaded with `node --import ./fast-sql.mjs`. The suites read the local D1 database by starting
// `wrangler d1 execute` for every query (about 1.5 s each). This answers single read-only queries straight from
// the SQLite file instead. Everything else, and any failure, goes to wrangler as before.
import cp from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';

const real = cp.spawnSync;
let Database = null;
try { ({ DatabaseSync: Database } = await import('node:sqlite')); } catch (e) { /* older Node: keep using wrangler */ }

function read(query, cwd) {
  const dir = path.join(cwd, '.wrangler/state/v3/d1/miniflare-D1DatabaseObject');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite');
  if (files.length !== 1) return null;
  const db = new Database(path.join(dir, files[0]), { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=5000');
    return db.prepare(query).all().map((row) => ({ ...row }));
  } finally { db.close(); }
}

cp.spawnSync = function (cmd, args, opts) {
  if (Database && Array.isArray(args) && args[0] === 'd1' && args[1] === 'execute' && args.includes('--local') && args.includes('--json') && opts && opts.cwd) {
    const i = args.indexOf('--command');
    const q = i > -1 ? String(args[i + 1]).trim().replace(/;$/, '') : '';
    if (/^SELECT\s/i.test(q) && !q.includes(';')) {
      try {
        const results = read(q, opts.cwd);
        if (results) return { status: 0, signal: null, stdout: JSON.stringify([{ results, success: true }]), stderr: '' };
      } catch (e) { /* fall through to wrangler */ }
    }
  }
  return real.apply(this, arguments);
};
syncBuiltinESMExports();
