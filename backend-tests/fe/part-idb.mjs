// Front-end test part: idb (the heavy history in IndexedDB). Run alone with: node fe/part-idb.mjs   (or all parts: node run-frontend.mjs)
import * as H from './harness.mjs';
import { IDBFactory } from 'fake-indexeddb';
const { BASE, PROJECT, GH_PORT, J, JSDOM, PORT, ResourceLoader, SITE_DIR, SignJWT, VirtualConsole, att, attNow, boot, check, crypto, deviceCount, ex, exportJWK, fileURLToPath, fs, generateKeyPair, ghLog, ghServer, good, hdr, here, http, jwk, openAcct, os, path, qfile, repo, sc, server, shaOf, signOut, sleep, slog, spawn, spawnSync, sql, tmp, token, until, visible, wr } = H;
const readIdb = (factory, key) => new Promise((res, rej) => { const r = factory.open('recall', 1); r.onsuccess = () => { const q = r.result.transaction('kv').objectStore('kv').get(key); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }; r.onerror = () => rej(r.error); });
const lsKeys = (d) => Object.keys(d.w.localStorage).filter((k) => /dqb_(exam_history|last_results)/.test(k));
const J2 = (x) => JSON.stringify(x);
const st = (d) => d.w.eval('Storage');   // Storage is a page-level constant, not a window property

await H.ready();
try {
  // M1 the one-time move: data in localStorage ends up in IndexedDB, the old copy is deleted only after a matching read-back
  const f1 = new IDBFactory();
  const hist = [{ id: 2000, attemptId: 'aaaaaaaa-0002', module: 'CPM', score: 50 }, { id: 1000, attemptId: 'aaaaaaaa-0001', module: 'CPM', score: 100 }];
  const results = { 'CPM|final_exam|topic|anatomy|larynx': { completedAt: 2000, total: 1, correct: 1, perQuestion: [{ id: 1 }] } };
  const M1 = await boot({ idb: f1, storage: { dqb_exam_history: J2(hist), dqb_last_results: J2(results) } });
  await until(() => st(M1).heavyMode() === 'idb', 5000);
  check('M1: the history and results moved to IndexedDB (read back equal) and the localStorage copies are gone', J2(await readIdb(f1, 'dqb_exam_history')) === J2(hist) && J2(await readIdb(f1, 'dqb_last_results')) === J2(results) && lsKeys(M1).length === 0, J2([lsKeys(M1), st(M1).heavyMode()]));
  check('M1: pages read the same data as before (history list and a stored result)', M1.S().getExamHistory().length === 2 && !!M1.S().getLastResults('CPM|final_exam|topic|anatomy|larynx'));
  check('M1: the limits are the larger ones', J2(st(M1).caps()) === J2({ results: 100, bytes: 0, history: 3000 }));

  // M2 it survives a reload, and a new exam is written through
  await M1.exam('larynx', [1, 0, 2]); await sleep(150);
  const f1h = await readIdb(f1, 'dqb_exam_history');
  check('M2: a new exam is saved to IndexedDB, not to localStorage', f1h.length === 3 && lsKeys(M1).length === 0, J2([f1h.length, lsKeys(M1)]));
  M1.close();
  const M2 = await boot({ idb: f1 });
  await until(() => st(M2).heavyMode() === 'idb', 5000);
  check('M2: after a reload the history and the new result (it replaced the older one of the same topic) are there', M2.S().getExamHistory().length === 3 && Object.values(st(M2)._get('dqb_last_results') || {}).some((r) => r.completedAt > 2000), J2([M2.S().getExamHistory().length]));

  // M3 two tabs: a change saved by one shows in the other when it is opened again
  const M3 = await boot({ idb: f1 });
  await until(() => st(M3).heavyMode() === 'idb', 5000);
  await M2.exam('larynx', [0, 0, 0]); await sleep(150);
  M3.w.document.dispatchEvent(new M3.w.Event('visibilitychange')); await sleep(250);
  check('M3: the other tab sees the new exam without losing anything', M3.S().getExamHistory().length === 4, String(M3.S().getExamHistory().length));
  [M2, M3].forEach((d) => d.close());

  // M4 no IndexedDB, or one that fails: the old behaviour, data untouched, smaller limits
  const M4 = await boot({ storage: { dqb_exam_history: J2(hist) } });
  await sleep(200);
  check('M4: without IndexedDB everything stays in localStorage, with the older limits', st(M4).heavyMode() === 'local' && !!M4.w.localStorage.getItem('dqb_exam_history') && J2(st(M4).caps()) === J2({ results: 40, bytes: 1500000, history: 500 }));
  M4.close();
  const M5 = await boot({ idb: { open() { throw new Error('storage is blocked'); } }, storage: { dqb_exam_history: J2(hist) } });
  await sleep(200);
  check('M5: an IndexedDB that fails leaves the history in localStorage and the pages working', st(M5).heavyMode() === 'local' && M5.S().getExamHistory().length === 2 && !!M5.w.localStorage.getItem('dqb_exam_history'));
  M5.close();

  // M6 the larger limit is real: 60 results are kept (the simple mode keeps 40)
  const f6 = new IDBFactory();
  const M6 = await boot({ idb: f6 });
  await until(() => st(M6).heavyMode() === 'idb', 5000);
  M6.w.eval(`for (let i = 1; i <= 60; i++) Storage.saveLastResults('CPM|final_exam|examtype||#' + (1000 + i), { completedAt: 1000 + i, total: 1, correct: 1, perQuestion: [{ id: i }] });`);
  check('M6: 60 detailed results are kept', Object.keys(st(M6)._get('dqb_last_results')).length === 60);
  M6.close();

  // M7 the sync works on top of it: guest exam imported at sign-in, then a second device restores everything
  const f7a = new IDBFactory(), f7b = new IDBFactory();
  const A = await boot({ idb: f7a }); await until(() => st(A).heavyMode() === 'idb', 5000);
  await A.exam('larynx', [1, 0, 2, undefined]);
  await A.signIn('uidIDB', 'idb@example.com');
  await until(() => att('uidIDB').n === 1, 8000);
  check('M7: a guest exam kept in IndexedDB is imported at sign-in', att('uidIDB').n === 1, J2(att('uidIDB')));
  const B = await boot({ idb: f7b }); await until(() => st(B).heavyMode() === 'idb', 5000);
  await B.signIn('uidIDB', 'idb@example.com');
  await until(() => B.S().getExamHistory().length === 1, 8000);
  check('M7: a second device with IndexedDB gets the history, and nothing is written to its localStorage', B.S().getExamHistory().length === 1 && lsKeys(B).length === 0, J2([B.S().getExamHistory().length, lsKeys(B)]));
  [A, B].forEach((d) => d.close());

  // M8 a new device with many exams shows "Restoring your history" with a real count while the pages come in, and the bar is gone at the end
  const X8 = await boot({ idb: new IDBFactory() }); await until(() => st(X8).heavyMode() === 'idb', 5000);
  await X8.signIn('uidRb', 'rb@example.com');
  await X8.exam('larynx', [1, 0, 2, undefined]); await X8.flush(); await until(() => X8.w.Sync._state().outbox.length === 0, 8000);
  sql(`INSERT INTO attempts (uid, attempt_id, epoch, created_at, client_ts, module, exam_type, subject, sub_subject, scope, score, correct, total, attempted, time_sec, review)
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 105)
    SELECT uid, 'bulk-attempt-' || i, epoch, created_at - i * 1000, client_ts - i * 1000, module, exam_type, subject, sub_subject, scope, score, correct, total, attempted, time_sec, review FROM attempts, n WHERE uid = 'uidRb' AND attempt_id NOT LIKE 'bulk-attempt-%'`);
  const Y8 = await boot({ idb: new IDBFactory() }); await until(() => st(Y8).heavyMode() === 'idb', 5000);
  const seen = [];
  const watch = setInterval(() => { const el = Y8.w.document.getElementById('restore-bar'); if (el) seen.push(el.textContent); }, 40);
  await Y8.signIn('uidRb', 'rb@example.com');
  await until(() => Y8.S().getExamHistory().length >= 106, 15000); await sleep(400);
  clearInterval(watch);
  check('M8: the restore bar shows a count while the pages arrive and is gone afterwards', seen.length > 0 && seen.every((t) => /^Restoring your history\u2026( \d+ of \d+)?$/.test(t)) && !Y8.w.document.getElementById('restore-bar') && Y8.S().getExamHistory().length === 106, J2({ seen: seen.slice(0, 3), n: Y8.S().getExamHistory().length }));
  [X8, Y8].forEach((d) => d.close());

  // M9 the diagnostic screen says which storage a device uses, and why when it is the simple one
  const M9 = await boot({ query: '?histdiag=1', idb: { open() { throw new Error('storage is blocked'); } } });
  await sleep(4700);
  const shown9 = (M9.w.document.querySelector('pre') || {}).textContent || '';
  check('M9: /?histdiag=1 shows the storage in use and the reason for the simple mode', /"storage": "local"/.test(shown9) && /storage is blocked/.test(shown9), shown9.slice(0, 200));
  M9.close();
} catch (e) { H.crash(e); } finally { await H.finish(); }
