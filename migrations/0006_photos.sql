-- Photos of items, numbered units and reported problems. Kept out of the inventory document, which has a 2 MB limit.
-- "ref" is what the photo is of, "lost" is the day it was first found to be no longer used. The pictures are JPEGs in
-- base64 (D1 hands binary back as a list of numbers, which is slow); the small one comes first so it is cheap to read.
CREATE TABLE photos (
  id TEXT PRIMARY KEY,
  ref TEXT NOT NULL,
  at INTEGER NOT NULL,
  lost TEXT,
  thumb TEXT NOT NULL,
  data TEXT NOT NULL
);
CREATE INDEX photos_ref ON photos(ref);
