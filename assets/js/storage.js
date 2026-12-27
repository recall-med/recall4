/**
 * ============================================================
 * Recall — storage.js  (v2 — sub-subject support)
 * ============================================================
 */

const STORAGE_KEYS = {
  STATS:          'dqb_stats',
  PROGRESS:       'dqb_progress',
  INCORRECT:      'dqb_incorrect',
  FLAGGED:        'dqb_flagged',
  EXAM_HISTORY:   'dqb_exam_history',
  CURRENT_EXAM:   'dqb_current_exam',
  SETTINGS:       'dqb_settings',
  LAST_RESULTS:   'dqb_last_results',
  TOPIC_EXAMS:    'dqb_topic_exams',
};

const Storage = {

  _get(key) {
    const H = this._heavy;
    if (H.mem && H.keys.includes(key)) return H.mem[key] === undefined ? null : H.mem[key];
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      console.warn(`[Storage] Failed to read "${key}":`, e);
      return null;
    }
  },

  _set(key, value) {
    const H = this._heavy;
    if (H.mem && H.keys.includes(key)) { H.mem[key] = value; this._heavyDirty(key); return; }
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      console.warn(`[Storage] Failed to write "${key}":`, e);
    }
  },

  _delete(key) {
    const H = this._heavy;
    if (H.mem && H.keys.includes(key)) { delete H.mem[key]; this._heavyDirty(key); return; }
    localStorage.removeItem(key);
  },

  // ─── Heavy collections: attempt history and detailed results ──────────────
  // With IndexedDB they live there: read into memory once at start (so every page reads them synchronously, as before) and written
  // through after each change. Without IndexedDB (or if anything about it fails) they stay in localStorage exactly as before, with
  // the smaller limits. The small, instantly-saved data (exam in progress, settings, progress, flags, Incorrect list, stats) always
  // stays in localStorage. Storage.heavyReady resolves when the choice is made; the app and the sync wait for it.
  _heavy: { keys: [STORAGE_KEYS.EXAM_HISTORY, STORAGE_KEYS.LAST_RESULTS], mem: null, db: null, mode: 'local', note: '', dirty: {}, rev: '', timer: null },

  heavyMode() { return this._heavy.mode; },
  // How much this device keeps: more with IndexedDB, the old limits otherwise
  caps() { return this._heavy.mode === 'idb' ? { results: 100, bytes: 0, history: 3000 } : { results: 40, bytes: 1500000, history: 500 }; },

  async initHeavy(factory) {
    const H = this._heavy;
    if (H.mem) return H.mode;
    try {
      const idb = factory || (typeof indexedDB !== 'undefined' ? indexedDB : null);
      if (!idb) throw new Error('IndexedDB is not available');
      const db = await new Promise((res, rej) => {
        const r = idb.open('recall', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); r.onblocked = () => rej(new Error('blocked'));
      });
      const read = k => new Promise((res, rej) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      const write = (k, v) => new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });
      const mem = {};
      for (const k of H.keys) { const v = await read(k); if (v !== undefined) mem[k] = v; }
      H.rev = (await read('rev')) || '';
      // One-time move from localStorage. The old copy is deleted only after the new one has been read back and matches; anything
      // that fails leaves localStorage untouched and the app in the simple mode below.
      for (const k of H.keys) {
        const raw = localStorage.getItem(k);
        if (raw == null) continue;
        let old; try { old = JSON.parse(raw); } catch (e) { continue; }   // unreadable: leave it alone
        const merged = this._mergeHeavy(k, mem[k], old);
        await write(k, merged);
        if (JSON.stringify(await read(k)) !== JSON.stringify(merged)) throw new Error('read-back did not match');
        mem[k] = merged;
        localStorage.removeItem(k);
      }
      H.db = db; H.mem = mem; H.mode = 'idb';
      try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch (e) { /* optional */ }
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') this._heavyFlush(); else this._heavyRefresh(); });
      }
    } catch (e) {
      H.mode = 'local'; H.mem = null; H.note = String((e && e.message) || e);
      console.warn('[Storage] history kept in the simple mode:', H.note);
    }
    return H.mode;
  },

  // Old copy and IndexedDB copy together, so nothing is lost if both exist
  _mergeHeavy(key, a, b) {
    if (a == null) return b;
    if (b == null) return a;
    if (key === STORAGE_KEYS.EXAM_HISTORY) {
      const seen = new Set(), out = [];
      [].concat(Array.isArray(a) ? a : [], Array.isArray(b) ? b : []).forEach(h => { const id = h && (h.attemptId || ('t' + h.id)); if (id && !seen.has(id)) { seen.add(id); out.push(h); } });
      return out.sort((x, y) => (y.id || 0) - (x.id || 0));
    }
    const out = { ...a };
    Object.keys(b || {}).forEach(k => { if (!out[k] || (b[k].completedAt || 0) > (out[k].completedAt || 0)) out[k] = b[k]; });
    return out;
  },

  _heavyDirty(key) {
    const H = this._heavy;
    H.dirty[key] = true;
    if (!H.timer) H.timer = Promise.resolve().then(() => this._heavyFlush());   // one write for a burst of changes
  },

  async _heavyFlush() {
    const H = this._heavy;
    H.timer = null;
    const keys = Object.keys(H.dirty);
    if (!H.db || !keys.length) return;
    H.dirty = {};
    const rev = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    try {
      await new Promise((res, rej) => {
        const t = H.db.transaction('kv', 'readwrite'), os = t.objectStore('kv');
        keys.forEach(k => { if (H.mem[k] === undefined) os.delete(k); else os.put(H.mem[k], k); });
        os.put(rev, 'rev');
        t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
      });
      H.rev = rev;
    } catch (e) {
      // Could not save to IndexedDB (storage full or cleared): keep a copy where it always worked
      console.warn('[Storage] IndexedDB write failed, kept in localStorage:', e);
      keys.forEach(k => { try { if (H.mem[k] !== undefined) localStorage.setItem(k, JSON.stringify(H.mem[k])); } catch (e2) { /* nothing more to do */ } });
    }
  },

  // Another tab may have saved since: take its copy when this tab has nothing waiting to be written
  async _heavyRefresh() {
    const H = this._heavy;
    if (!H.db || Object.keys(H.dirty).length) return;
    try {
      const read = k => new Promise((res, rej) => { const q = H.db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      const rev = (await read('rev')) || '';
      if (rev === H.rev || Object.keys(H.dirty).length) return;
      for (const k of H.keys) { const v = await read(k); if (v === undefined) delete H.mem[k]; else H.mem[k] = v; }
      H.rev = rev;
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('recall-history-refreshed'));
    } catch (e) { /* the next visit tries again */ }
  },

  // ─── Question-count cache ─────────────────────────────────────────────────
  // Remembers how many questions each topic file has, so pages can open instantly
  // instead of waiting on every data file. Deliberately NOT in STORAGE_KEYS: it is
  // not user progress, so Reset Progress must not clear it.
  getCountCache()      { return this._get('dqb_count_cache') || {}; },
  saveCountCache(map)  { this._set('dqb_count_cache', map); },

  // ─── Stats ────────────────────────────────────────────────────────────────

  getStats() {
    return this._get(STORAGE_KEYS.STATS) || {
      totalAttempted: 0, totalCorrect: 0, totalIncorrect: 0,
      completedExams: 0, totalTimeSpentSec: 0,
    };
  },

  updateStats(delta) {
    const stats = this.getStats();
    Object.keys(delta).forEach(k => { if (typeof stats[k] === 'number') stats[k] += delta[k]; });
    this._set(STORAGE_KEYS.STATS, stats);
    return stats;
  },

  // ─── Progress — now keyed by module|examType|subject|subSubject ───────────

  getProgress() {
    return this._get(STORAGE_KEYS.PROGRESS) || {};
  },

  setSubjectProgress(module, examType, subject, subSubject, data) {
    const progress = this.getProgress();
    const key = `${module}|${examType}|${subject}|${subSubject}`;
    progress[key] = { ...(progress[key] || {}), ...data, updatedAt: Date.now() };
    this._set(STORAGE_KEYS.PROGRESS, progress);
  },

  getSubjectProgress(module, examType, subject, subSubject) {
    const key = `${module}|${examType}|${subject}|${subSubject}`;
    return (this.getProgress())[key] || null;
  },

  // ─── Incorrect questions ──────────────────────────────────────────────────

  getIncorrect() { return this._get(STORAGE_KEYS.INCORRECT) || []; },

  addIncorrect(entry) {
    const list = this.getIncorrect();
    const uid  = `${entry.module}|${entry.examType}|${entry.subject}|${entry.subSubject}|${entry.id}`;
    const idx  = list.findIndex(q => q.uid === uid);
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...entry, updatedAt: Date.now() };
    } else {
      list.push({ ...entry, uid, addedAt: Date.now() });
    }
    this._set(STORAGE_KEYS.INCORRECT, list);
  },

  removeIncorrect(uid) {
    this._set(STORAGE_KEYS.INCORRECT, this.getIncorrect().filter(q => q.uid !== uid));
  },

  clearAllIncorrect() { this._set(STORAGE_KEYS.INCORRECT, []); },

  // ─── Flagged ──────────────────────────────────────────────────────────────

  getFlagged() { return this._get(STORAGE_KEYS.FLAGGED) || []; },

  toggleFlag(entry) {
    const uid   = `${entry.module}|${entry.examType}|${entry.subject}|${entry.subSubject}|${entry.id}`;
    let flags   = this.getFlagged();
    const idx   = flags.findIndex(f => f.uid === uid);
    if (idx >= 0) {
      flags.splice(idx, 1);
      this._set(STORAGE_KEYS.FLAGGED, flags);
      return false;
    } else {
      flags.push({ ...entry, uid, flaggedAt: Date.now() });
      this._set(STORAGE_KEYS.FLAGGED, flags);
      return true;
    }
  },

  // ─── Exam history ─────────────────────────────────────────────────────────

  getExamHistory() { return this._get(STORAGE_KEYS.EXAM_HISTORY) || []; },

  addExamResult(result) {
    const history = this.getExamHistory();
    history.unshift({ ...result, id: Date.now() });
    if (history.length > this.caps().history) history.length = this.caps().history;
    this._set(STORAGE_KEYS.EXAM_HISTORY, history);
  },

  // ─── Last attempt of a scope (kept on this device for the Analytics view) ───
  // One full result per topic / subject / exam type (the newest 12 scopes). Practice runs ("retry incorrect") never land here.

  questionUid(e) { return `${e.module}|${e.examType}|${e.subject}|${e.subSubject}|${e.id}`; },
  resultsKey(c)  { return c.scope === 'custom' ? 'custom' : [c.module, c.examType, c.scope || 'topic', c.subject || '', c.subSubject || ''].join('|'); },

  // A topic keeps ONE record under its key (a retry merges into it). A full exam (subject / exam type) and the custom exams
  // keep every attempt, because the topics in them can differ: stored under `key#<completedAt>`, listed newest first.
  getLastResults(key) { const all = this._get(STORAGE_KEYS.LAST_RESULTS); return (all && all[key]) || (this.listAttempts(key)[0] || null); },

  listAttempts(key) {
    const all = this._get(STORAGE_KEYS.LAST_RESULTS) || {};
    return Object.keys(all).filter(k => k === key || k.startsWith(key + '#')).map(k => ({ ...all[k], _key: k }))
      .sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0));
  },

  saveAttempt(key, results) { this.saveLastResults(`${key}#${results.completedAt || Date.now()}`, results); },

  // Newest 100 records with IndexedDB; without it the newest 40 and about 1.5 MB of text (oldest go first)
  saveLastResults(key, results) {
    try { if (JSON.stringify(results).length > 600000) return; } catch (e) { return; }
    const all  = this._get(STORAGE_KEYS.LAST_RESULTS) || {};
    all[key]   = results;
    const order = Object.keys(all).sort((a, b) => (all[b].completedAt || 0) - (all[a].completedAt || 0));
    const cap = this.caps();
    order.slice(cap.results).forEach(k => delete all[k]);
    let size = cap.bytes ? JSON.stringify(all).length : 0;
    for (let i = order.length - 1; i > 0 && cap.bytes && size > cap.bytes; i--) { if (all[order[i]] && order[i] !== key) { size -= JSON.stringify(all[order[i]]).length; delete all[order[i]]; } }
    this._set(STORAGE_KEYS.LAST_RESULTS, all);
  },

  // ─── Current exam ────────────────────────────────────────────────────────

  saveCurrentExam(state)  { this._set(STORAGE_KEYS.CURRENT_EXAM, state); },
  loadCurrentExam()       { return this._get(STORAGE_KEYS.CURRENT_EXAM); },
  clearCurrentExam()      { this._delete(STORAGE_KEYS.CURRENT_EXAM); },

  // ─── Unfinished exam of a topic (one per topic, so the topic page can offer "Continue" on its own) ───
  // Separate from the single current-exam slot above, which the dashboard card uses: starting another exam replaces
  // that slot but leaves each topic's own unfinished exam alone. Device-local, not synced.
  getTopicExam(key) { const all = this._get(STORAGE_KEYS.TOPIC_EXAMS); const e = all && all[key]; return e && e.state && !e.state.submitted ? e : null; },
  saveTopicExam(key, exam) {
    try { if (JSON.stringify(exam).length > 600000) return; } catch (e) { return; }
    const all = this._get(STORAGE_KEYS.TOPIC_EXAMS) || {};
    all[key] = exam;
    this._set(STORAGE_KEYS.TOPIC_EXAMS, all);
  },
  clearTopicExam(key) {
    const all = this._get(STORAGE_KEYS.TOPIC_EXAMS);
    if (!all || !(key in all)) return;
    delete all[key];
    if (Object.keys(all).length) this._set(STORAGE_KEYS.TOPIC_EXAMS, all); else this._delete(STORAGE_KEYS.TOPIC_EXAMS);
  },

  // ─── Settings ─────────────────────────────────────────────────────────────

  getSettings()           { return this._get(STORAGE_KEYS.SETTINGS) || {}; },
  saveSetting(key, value) {
    const s = this.getSettings(); s[key] = value; this._set(STORAGE_KEYS.SETTINGS, s);
  },

  resetAll() {
    Object.values(STORAGE_KEYS).forEach(k => this._delete(k));
  },

  // Wipe all history but keep flagged questions
  wipeHistory() {
    const flagged = this.getFlagged();
    Object.values(STORAGE_KEYS).forEach(k => this._delete(k));
    if (flagged.length > 0) this._set(STORAGE_KEYS.FLAGGED, flagged);
  },
};

// Choose where the heavy collections live as early as possible; the app and the sync wait for this.
Storage.heavyReady = Storage.initHeavy().catch(() => 'local');
