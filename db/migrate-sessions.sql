-- Cross-device resume. Run once in the D1 console BEFORE uploading the code.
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
