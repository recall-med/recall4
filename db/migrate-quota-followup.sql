-- Recall quota follow-up: migration for the LIVE database (run in the D1 console BEFORE uploading the code).
-- Needs db/migrate-quota-round.sql to have been run already. A fresh database needs only db/schema.sql.
-- Run the parts one after another; part 3 is a single statement on its own. Do it when nobody is submitting an exam
-- (the trigger is missing for a moment between parts 2 and 3; part 4 rebuilds every total from the stored exams, so nothing is lost).

-- PART 1: lifetime totals for the admin Students list (a second run fails with "duplicate column", which is harmless).
ALTER TABLE users ADD COLUMN all_exams INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN all_attempted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN all_correct INTEGER NOT NULL DEFAULT 0;

-- PART 2: remove the old trigger (it is replaced in part 3).
DROP TRIGGER IF EXISTS attempts_rollup;

-- PART 3: the new trigger, as ONE statement on its own, from CREATE to END;
CREATE TRIGGER attempts_rollup AFTER INSERT ON attempts
BEGIN
  UPDATE users SET
    data_version = data_version + 1,
    stat_exams = stat_exams + (reset_epoch = NEW.epoch),
    stat_attempted = stat_attempted + (reset_epoch = NEW.epoch) * COALESCE(NEW.attempted, 0),
    stat_correct = stat_correct + (reset_epoch = NEW.epoch) * COALESCE(NEW.correct, 0),
    stat_time = stat_time + (reset_epoch = NEW.epoch) * COALESCE(NEW.time_sec, 0),
    all_exams = all_exams + 1,
    all_attempted = all_attempted + COALESCE(NEW.attempted, 0),
    all_correct = all_correct + COALESCE(NEW.correct, 0),
    last_exam_at = MAX(COALESCE(last_exam_at, 0), NEW.created_at),
    first_exam_at = COALESCE(first_exam_at, NEW.created_at)
  WHERE uid = NEW.uid;
  INSERT INTO daily (day, hour, module, subject, exams, attempted, correct, time_sec)
  VALUES (NEW.created_at / 86400000, (NEW.created_at / 3600000) % 24, COALESCE(NEW.module, ''), COALESCE(NEW.subject, ''),
          1, COALESCE(NEW.attempted, 0), COALESCE(NEW.correct, 0), COALESCE(NEW.time_sec, 0))
  ON CONFLICT (day, hour, module, subject) DO UPDATE SET
    exams = exams + 1, attempted = attempted + excluded.attempted,
    correct = correct + excluded.correct, time_sec = time_sec + excluded.time_sec;
  INSERT OR IGNORE INTO user_weeks (uid, week) VALUES (NEW.uid, NEW.created_at / 604800000);
END;

-- PART 4: rebuild every running total from the stored exams (safe to run again at any time).
UPDATE users SET
  stat_exams = (SELECT COUNT(*) FROM attempts a WHERE a.uid = users.uid AND a.epoch = users.reset_epoch),
  stat_attempted = (SELECT COALESCE(SUM(a.attempted), 0) FROM attempts a WHERE a.uid = users.uid AND a.epoch = users.reset_epoch),
  stat_correct = (SELECT COALESCE(SUM(a.correct), 0) FROM attempts a WHERE a.uid = users.uid AND a.epoch = users.reset_epoch),
  stat_time = (SELECT COALESCE(SUM(a.time_sec), 0) FROM attempts a WHERE a.uid = users.uid AND a.epoch = users.reset_epoch),
  all_exams = (SELECT COUNT(*) FROM attempts a WHERE a.uid = users.uid),
  all_attempted = (SELECT COALESCE(SUM(a.attempted), 0) FROM attempts a WHERE a.uid = users.uid),
  all_correct = (SELECT COALESCE(SUM(a.correct), 0) FROM attempts a WHERE a.uid = users.uid),
  last_exam_at = (SELECT MAX(a.created_at) FROM attempts a WHERE a.uid = users.uid),
  first_exam_at = (SELECT MIN(a.created_at) FROM attempts a WHERE a.uid = users.uid);
