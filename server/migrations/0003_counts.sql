-- Anonymous usage totals, one row per day, event and detail. Nothing here says who: no id, no address, no cookie.
CREATE TABLE daily_counts (
  day    TEXT    NOT NULL,           -- UTC date, 2026-12-12
  event  TEXT    NOT NULL,           -- see src/events.ts
  detail TEXT    NOT NULL DEFAULT '', -- one of a short fixed list per event (language, input, tempo band...)
  count  INTEGER NOT NULL DEFAULT 0,
  total  INTEGER NOT NULL DEFAULT 0, -- a running sum for events that carry a number (seconds practised)
  PRIMARY KEY (day, event, detail)
);
