// Cross-device resume. Saves a half-finished exam only when the student leaves it, and shows other devices' saves as
// stubs ({remote:true}) in the normal local slots. The full exam is fetched when Resume is tapped.
window.Resume = (function () {
  var sent = {}, ended = {}, bridge = null, STORE = 'dqb_resume_ended';
  try { ended = JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) {}
  function keep() { try { localStorage.setItem(STORE, JSON.stringify(ended)); } catch (e) {} }
  function keyOf(c) { return c.scope || c.retryOf ? 'current' : Storage.resultsKey(c); }
  function ready() { return !!bridge && bridge.tracking(); }

  async function save() {
    if (!ready() || (window.Ops && Ops.highLoad && Ops.highLoad())) return;
    var e = Storage.loadCurrentExam();
    if (!e || e.remote || !e.state || e.state.submitted) return;
    var s = e.state, key = keyOf(e.config), answered = Object.keys(s.answers || {}).length;
    var mark = JSON.stringify([s.answers, s.currentIndex, s.flagged]);
    if (!answered || sent[key] === mark) return;
    var elapsed = (s.elapsedMs || 0) + (s.paused ? 0 : Date.now() - s.startTime);
    sent[key] = mark;
    delete ended[key]; keep();
    try {
      var res = await bridge.api('/session', 'PUT', {
        baseEpoch: bridge.epoch(), key: key, updatedAt: e.savedAt || Date.now(),
        summary: { answered: answered, total: e.questions.length, title: '', index: s.currentIndex, config: e.config },
        data: { config: e.config, ids: e.questions.map(function (q) { return [q._subject || e.config.subject, q._subSubject || e.config.subSubject, q.id]; }),
          answers: s.answers, currentIndex: s.currentIndex, flagged: s.flagged, elapsedMs: elapsed }
      }, { keepalive: true });
      if (res.skipped) delete sent[key]; else { bridge.saved(res.dataVersion); markSynced(key, mark); }
    } catch (err) { delete sent[key]; }   // tried again the next time the student leaves
  }

  // A copy the server holds: if the server later drops it, it was finished or abandoned on another device.
  function markSynced(key, mark) {
    function same(x) { return x && x.state && !x.remote && JSON.stringify([x.state.answers, x.state.currentIndex, x.state.flagged]) === mark; }
    var cur = Storage.loadCurrentExam(), topic = key === 'current' ? null : Storage.getTopicExam(key);
    if (same(cur) && keyOf(cur.config) === key) { cur.synced = true; Storage.saveCurrentExam(cur); }
    if (same(topic)) { topic.synced = true; Storage.saveTopicExam(key, topic); }
  }

  // Finished or abandoned. Finishing travels with the attempt upload; abandoning is sent at once and retried with the next upload.
  function end(config, now) {
    if (!config || !ready()) return;
    var key = keyOf(config);
    ended[key] = true; delete sent[key]; keep();
    if (now) bridge.api('/session', 'PUT', { baseEpoch: bridge.epoch(), key: key, data: null }, { keepalive: true })
      .then(function () { delete ended[key]; keep(); }).catch(function () {});
  }

  function stub(r) {
    var answers = {};
    for (var i = 0; i < r.answered; i++) answers[i] = 0;
    return { remote: true, key: r.key, savedAt: r.updatedAt, config: r.config, questions: new Array(r.total).fill(null),
      state: { currentIndex: r.index, answers: answers, flagged: [], submitted: false } };
  }

  function merge(list) {
    if (!list) return;
    var busy = typeof App !== 'undefined' && (App.currentPage === 'exam' || App.currentPage === 'resume-exam');
    var cur = Storage.loadCurrentExam(), live = {}, newest = null;
    list.forEach(function (r) {
      if (ended[r.key]) return;
      if (!r.config) {   // closed on some device: drop any copy saved before that
        var t = r.key === 'current' ? null : Storage.getTopicExam(r.key);
        if (t && (t.savedAt || 0) < r.updatedAt) Storage.clearTopicExam(r.key);
        if (!busy && cur && (cur.savedAt || 0) < r.updatedAt && (cur.key || keyOf(cur.config)) === r.key) { Storage.clearCurrentExam(); cur = null; }
        return;
      }
      live[r.key] = true;
      if (!newest || r.updatedAt > newest.updatedAt) newest = r;
      if (r.key === 'current') return;
      var local = Storage.getTopicExam(r.key);
      if (!local || r.updatedAt > (local.savedAt || 0)) Storage.saveTopicExam(r.key, stub(r));
    });
    // Stubs whose exam was finished or abandoned elsewhere disappear.
    var topics = Storage._get(STORAGE_KEYS.TOPIC_EXAMS) || {};
    Object.keys(topics).forEach(function (k) { if ((topics[k].remote || topics[k].synced) && !live[k]) Storage.clearTopicExam(k); });
    if (busy) return;
    if (cur && (cur.remote || cur.synced) && !live[cur.key || keyOf(cur.config)]) { Storage.clearCurrentExam(); cur = null; }
    if (newest && (!cur || newest.updatedAt > (cur.savedAt || 0))) Storage.saveCurrentExam(stub(newest));
  }

  // Turns a stub into a real saved exam, rebuilding the questions from the question files.
  async function materialise(s) {
    if (!ready()) return null;
    try {
      var got = (await bridge.api('/session', 'POST', { key: s.key })).session;
      if (!got) return null;
      var d = got.data, qs = [];
      for (var i = 0; i < d.ids.length; i++) {
        var id = d.ids[i], file = await bridge.questions([d.config.module, d.config.examType, id[0], id[1]].join('|'));
        var q = file.find(function (x) { return x.id === id[2]; });
        if (q) qs.push(Object.assign({}, q, { _subject: id[0], _subSubject: id[1], _subSubjectLabel: bridge.label(d.config.module, d.config.examType, id[0], id[1]), old: i }));
      }
      if (!qs.length) return null;
      var answers = {}, flagged = [];
      qs.forEach(function (q, n) {   // removed questions are skipped, so positions are re-numbered
        if (d.answers[q.old] !== undefined) answers[n] = d.answers[q.old];
        if ((d.flagged || []).indexOf(q.old) !== -1) flagged.push(n);
        delete q.old;
      });
      return { savedAt: got.updatedAt, config: d.config, questions: qs, state: { currentIndex: Math.min(d.currentIndex, qs.length - 1),
        answers: answers, flagged: flagged, startTime: Date.now(), endTime: null, elapsedMs: d.elapsedMs, paused: false, submitted: false } };
    } catch (err) {
      if (typeof UI !== 'undefined' && UI.toast) UI.toast('Could not load that exam. Check your connection.', 'info');
      return null;
    }
  }

  document.addEventListener('visibilitychange', function () { if (document.hidden) save(); });
  window.addEventListener('pagehide', function () { save(); });
  return { connect: function (b) { bridge = b; }, save: save, end: end, merge: merge, materialise: materialise,
    ended: function () { return Object.keys(ended); }, cleared: function (keys) { keys.forEach(function (k) { delete ended[k]; }); keep(); },
    reset: function () { sent = {}; ended = {}; keep(); } };
})();
