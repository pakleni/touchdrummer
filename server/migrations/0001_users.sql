-- One row per person. Their progress, settings and songs are one JSON document; stroke recordings stay on the device.
CREATE TABLE users (
  id          INTEGER PRIMARY KEY,
  google_sub  TEXT    NOT NULL UNIQUE,  -- Google's stable account id, the only thing kept about who they are
  data        TEXT,                     -- the JSON document, null until the first sync
  version     INTEGER NOT NULL DEFAULT 0, -- bumped on every write, so a stale device can be refused
  created_at  INTEGER NOT NULL,         -- ms since the epoch
  updated_at  INTEGER NOT NULL
);
