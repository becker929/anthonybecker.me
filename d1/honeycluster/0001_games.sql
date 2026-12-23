-- One row per game people played at /honeycluster/. tape: its seed and orders, base64 (see tape.rs
-- in the isoshards-mini repo). Nothing in here says who played.
CREATE TABLE games (
  n INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  rules TEXT NOT NULL,
  tape TEXT NOT NULL,
  first_at TEXT NOT NULL,
  last_at TEXT NOT NULL
);
