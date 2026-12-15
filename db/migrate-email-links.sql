-- Run once in the D1 console: tables for 1-hour email links and the send counters.
CREATE TABLE IF NOT EXISTS email_links (id TEXT PRIMARY KEY, sealed TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS email_sends (k TEXT PRIMARY KEY, n INTEGER NOT NULL, since INTEGER NOT NULL, last INTEGER NOT NULL);
