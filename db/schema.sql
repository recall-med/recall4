-- Recall cloud sync schema (Cloudflare D1). Paste into the D1 console.
CREATE TABLE users (
  uid TEXT PRIMARY KEY,
  reset_epoch INTEGER NOT NULL DEFAULT 0,
  session_version INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  settings TEXT NOT NULL DEFAULT '{}',
  session TEXT,
  first_name TEXT,
  last_name TEXT,
  email TEXT,
  blocked INTEGER NOT NULL DEFAULT 0,
  is_admin INTEGER NOT NULL DEFAULT 0,
  -- Quota round: raised by every accepted change, so a pull that already holds this number can be answered cheaply.
  data_version INTEGER NOT NULL DEFAULT 0,
  -- Running totals for the CURRENT reset epoch (kept by the attempts_rollup trigger, zeroed by a reset): no scan per pull.
  stat_exams INTEGER NOT NULL DEFAULT 0,
  stat_attempted INTEGER NOT NULL DEFAULT 0,
  stat_correct INTEGER NOT NULL DEFAULT 0,
  stat_time INTEGER NOT NULL DEFAULT 0,
  last_exam_at INTEGER,
  first_exam_at INTEGER,
  -- Lifetime totals (all reset epochs, what the admin Students list shows); never zeroed by a reset, zeroed when an admin removes the student.
  all_exams INTEGER NOT NULL DEFAULT 0,
  all_attempted INTEGER NOT NULL DEFAULT 0,
  all_correct INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE scopes (
  uid TEXT NOT NULL,
  scope_key TEXT NOT NULL,
  progress TEXT NOT NULL DEFAULT '{}',
  incorrect TEXT NOT NULL DEFAULT '{}',
  flags TEXT NOT NULL DEFAULT '{}',
  version INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (uid, scope_key)
);

CREATE TABLE attempts (
  uid TEXT NOT NULL,
  attempt_id TEXT NOT NULL,
  epoch INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  client_ts INTEGER,
  module TEXT, exam_type TEXT, subject TEXT, sub_subject TEXT, scope TEXT,
  score INTEGER, correct INTEGER, total INTEGER, attempted INTEGER, time_sec INTEGER,
  review TEXT,
  PRIMARY KEY (uid, attempt_id)
);
CREATE INDEX attempts_by_time ON attempts (uid, created_at);

-- Quota round rollups for the admin dashboard (no identity in `daily`; `user_weeks` is deleted with the account).
-- WITHOUT ROWID: one structure per row, so one write per change (rule 3 in RECALL_HANDOFF section 16).
CREATE TABLE daily (
  day INTEGER NOT NULL,        -- UTC day number: created_at / 86400000
  hour INTEGER NOT NULL,       -- UTC hour 0-23
  module TEXT NOT NULL,
  subject TEXT NOT NULL,
  exams INTEGER NOT NULL,
  attempted INTEGER NOT NULL,
  correct INTEGER NOT NULL,
  time_sec INTEGER NOT NULL,
  PRIMARY KEY (day, hour, module, subject)
) WITHOUT ROWID;

CREATE TABLE user_weeks (
  uid TEXT NOT NULL,
  week INTEGER NOT NULL,       -- created_at / 604800000
  PRIMARY KEY (uid, week)
) WITHOUT ROWID;

-- Fires only for rows that were really inserted, so a repeated (ignored) attempt is never counted twice.
-- ONE users-row write per inserted exam carries the version bump, the epoch totals, the lifetime totals and first/last exam.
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

-- Email links (1 hour) and send counters. No email address or one-time code is stored in readable form.
CREATE TABLE IF NOT EXISTS email_links (id TEXT PRIMARY KEY, sealed TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS email_sends (k TEXT PRIMARY KEY, n INTEGER NOT NULL, since INTEGER NOT NULL, last INTEGER NOT NULL);

-- Ops round: one row per global switch. `maintenance` holds {"on":bool,"from":<ms since 1970>|absent}; the API middleware reads it
-- (cached 30 s per running instance) and answers 503 `maintenance` to everyone except administrators while it is on.
CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
INSERT OR IGNORE INTO app_settings (key, value) VALUES ('maintenance', '{"on":false}');

-- Cross-device resume: one row per half-finished exam.
CREATE TABLE IF NOT EXISTS sessions (
  uid TEXT NOT NULL,
  key TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (uid, key)
) WITHOUT ROWID;
CREATE TRIGGER IF NOT EXISTS sessions_added AFTER INSERT ON sessions
BEGIN
  UPDATE users SET data_version = data_version + 1 WHERE uid = NEW.uid;
END;
CREATE TRIGGER IF NOT EXISTS sessions_changed AFTER UPDATE ON sessions
BEGIN
  UPDATE users SET data_version = data_version + 1 WHERE uid = NEW.uid;
END;
