-- Recall quota round: migration for the LIVE database (run in the D1 console BEFORE uploading the code).
-- Safe order. Run the parts one after another; part 4 is a single statement on its own.
-- A fresh database does not need this file: db/schema.sql already contains all of it.

-- PART 1: new columns on users (run once; a second run fails with "duplicate column", which is harmless).
ALTER TABLE users ADD COLUMN data_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN stat_exams INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN stat_attempted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN stat_correct INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN stat_time INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN last_exam_at INTEGER;
ALTER TABLE users ADD COLUMN first_exam_at INTEGER;

-- PART 2: the two rollup tables.
CREATE TABLE IF NOT EXISTS daily (
  day INTEGER NOT NULL, hour INTEGER NOT NULL, module TEXT NOT NULL, subject TEXT NOT NULL,
  exams INTEGER NOT NULL, attempted INTEGER NOT NULL, correct INTEGER NOT NULL, time_sec INTEGER NOT NULL,
  PRIMARY KEY (day, hour, module, subject)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS user_weeks (
  uid TEXT NOT NULL, week INTEGER NOT NULL, PRIMARY KEY (uid, week)
) WITHOUT ROWID;

-- PART 3: fill everything from the attempts that already exist (safe to run again: it rebuilds from scratch).
UPDATE users SET
  stat_exams = (SELECT COUNT(*) FROM attempts a WHERE a.uid = users.uid AND a.epoch = users.reset_epoch),
  stat_attempted = (SELECT COALESCE(SUM(a.attempted), 0) FROM attempts a WHERE a.uid = users.uid AND a.epoch = users.reset_epoch),
  stat_correct = (SELECT COALESCE(SUM(a.correct), 0) FROM attempts a WHERE a.uid = users.uid AND a.epoch = users.reset_epoch),
  stat_time = (SELECT COALESCE(SUM(a.time_sec), 0) FROM attempts a WHERE a.uid = users.uid AND a.epoch = users.reset_epoch),
  last_exam_at = (SELECT MAX(a.created_at) FROM attempts a WHERE a.uid = users.uid),
  first_exam_at = (SELECT MIN(a.created_at) FROM attempts a WHERE a.uid = users.uid);
DELETE FROM daily;
INSERT INTO daily (day, hour, module, subject, exams, attempted, correct, time_sec)
  SELECT created_at / 86400000, (created_at / 3600000) % 24, COALESCE(module, ''), COALESCE(subject, ''),
         COUNT(*), COALESCE(SUM(attempted), 0), COALESCE(SUM(correct), 0), COALESCE(SUM(time_sec), 0)
  FROM attempts GROUP BY 1, 2, 3, 4;
DELETE FROM user_weeks;
INSERT INTO user_weeks (uid, week) SELECT DISTINCT uid, created_at / 604800000 FROM attempts;

-- PART 4: the trigger (paste this one statement on its own, from CREATE to END;). Do it LAST, after part 3.
CREATE TRIGGER attempts_rollup AFTER INSERT ON attempts
BEGIN
  UPDATE users SET
    stat_exams = stat_exams + (reset_epoch = NEW.epoch),
    stat_attempted = stat_attempted + (reset_epoch = NEW.epoch) * COALESCE(NEW.attempted, 0),
    stat_correct = stat_correct + (reset_epoch = NEW.epoch) * COALESCE(NEW.correct, 0),
    stat_time = stat_time + (reset_epoch = NEW.epoch) * COALESCE(NEW.time_sec, 0),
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
