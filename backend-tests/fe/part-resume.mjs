// Cross-device resume on two devices. Run alone with: node fe/part-resume.mjs
import * as H from './harness.mjs';
const { J, boot, check, sleep, until } = H;

await H.ready();
try {
  const A = await boot(); await A.signIn('uidres', 'uidres@example.com');
  const B = await boot(); await B.signIn('uidres', 'uidres@example.com');
  await until(() => B.w.Sync.status() !== 'syncing', 5000);
  const E = A.w.eval('ExamEngine'), BE = B.w.eval('ExamEngine');
  check('fixture loads', true);
  const key = A.w.eval("Storage.resultsKey({ module: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx' })");
  const stubOf = (d) => d.w.eval(`Storage.getTopicExam(${J(key)})`);
  await E.init({ module: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx', subSubjectLabel: 'larynx', immediateFeedback: true });
  E.state.answers[0] = 1; E.goTo(1); E.state.answers[1] = 2; E.save();
  Object.defineProperty(A.w.document, 'hidden', { value: true, configurable: true });
  A.w.document.dispatchEvent(new A.w.Event('visibilitychange'));
  await until(() => !!(stubOf(A) || {}).synced, 8000);
  check('leaving the tab saves the exam', !!(stubOf(A) || {}).synced, J(A.errors.slice(0, 3)));
  await B.w.Sync.syncNow('force'); await until(() => !!stubOf(B), 8000);
  check('second device gets a stub, not the answers', !!stubOf(B) && stubOf(B).remote === true);
  check('second device gets the dashboard slot too', !!(B.S().loadCurrentExam() || {}).remote);
  B.w.eval('App').navigate('dashboard'); await sleep(600);
  check('second device shows the dashboard banner', !!B.w.document.getElementById('resume-banner'));
  B.w.eval('App').navigate('resume-exam', { key }); await until(() => !!(BE.config && BE.questions.length), 8000);
  check('Resume loads the other device\'s answers and position', BE.state.answers[0] === 1 && BE.state.answers[1] === 2 && BE.state.currentIndex === 1, J([BE.state && BE.state.answers, B.errors.slice(0, 3)]));
  check('no key appears in the address', !/anatomy%7C|anatomy\|/.test(B.w.location.href), B.w.location.href);
  await BE.submit(); await B.flush(); await until(() => B.w.Sync._state().outbox.length === 0, 8000);
  await A.w.Sync.syncNow('force'); await until(() => !stubOf(A), 8000);
  check('finishing on the second device removes the card on the first', !stubOf(A) && !A.S().loadCurrentExam(), J([!!stubOf(A), !!A.S().loadCurrentExam()]));
  const hide = async (d) => { Object.defineProperty(d.w.document, 'hidden', { value: true, configurable: true }); d.w.document.dispatchEvent(new d.w.Event('visibilitychange')); await sleep(1500); };
  await E.init({ module: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx', subSubjectLabel: 'larynx' });
  E.state.answers[0] = 0; E.save(); await hide(A);
  A.w.eval(`(() => { const x = Storage.loadCurrentExam(); delete x.synced; Storage.saveCurrentExam(x); const t = Storage.getTopicExam(${J(key)}); delete t.synced; Storage.saveTopicExam(${J(key)}, t); })()`);
  A.w.Resume.reset();
  await B.w.Sync.syncNow('force'); await until(() => !!stubOf(B), 8000);
  B.w.eval('App').navigate('resume-exam', { key }); await until(() => !!(BE.config && !BE.state.submitted), 8000);
  await BE.submit(); await B.flush(); await until(() => B.w.Sync._state().outbox.length === 0, 8000);
  await hide(A);
  await B.w.Sync.syncNow('force'); await sleep(1500);
  check('tab closed mid-save: the old copy does not come back on the finishing device', !stubOf(B) && !B.S().loadCurrentExam());
  await A.w.Sync.syncNow('force'); await until(() => !stubOf(A), 8000);
  check('tab closed mid-save: the old card goes away on the first device', !stubOf(A) && !A.S().loadCurrentExam());
  H.teardown();
  [A, B].forEach((d) => d.close());
} catch (e) { H.crash(e); } finally { await H.finish(); }
