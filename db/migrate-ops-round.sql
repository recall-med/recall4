-- Ops round (2026-12-15). Run these TWO statements in the D1 console BEFORE uploading the new files.
-- Each is safe to run twice. Run them one at a time if the console complains about several statements at once.

-- 1. The small settings table (one row per switch; WITHOUT ROWID so a change writes one structure only).
CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;

-- 2. The maintenance switch, OFF. (Change it later from the admin dashboard, System tab, never by hand.)
INSERT OR IGNORE INTO app_settings (key, value) VALUES ('maintenance', '{"on":false}');

-- Check afterwards (expect one row: maintenance | {"on":false}):
-- SELECT key, value FROM app_settings;
