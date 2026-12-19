-- Private calendar (iCal) feed links: one secret link per feed, optionally limited to some item categories.
CREATE TABLE feeds (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  cats TEXT NOT NULL DEFAULT '[]',
  created TEXT NOT NULL
);
CREATE INDEX feeds_user ON feeds (user_id);
