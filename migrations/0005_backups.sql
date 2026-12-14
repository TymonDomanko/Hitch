-- Automatic nightly copies of the inventory document (gzip + base64), so a bad import or mistake can be rolled back.
CREATE TABLE backups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  taken TEXT NOT NULL,
  kind TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  data TEXT NOT NULL
);
-- Old returned/cancelled bookings and old activity-log entries are moved here instead of being deleted.
CREATE TABLE archive (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  ref TEXT,
  day TEXT NOT NULL,
  data TEXT NOT NULL
);
CREATE UNIQUE INDEX archive_ref ON archive(kind, ref) WHERE ref IS NOT NULL;
CREATE INDEX archive_day ON archive(kind, day);
