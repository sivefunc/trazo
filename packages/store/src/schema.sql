-- The store's tables (spec 6.5). Times are ISO 8601 in UTC. Objects (screenshots, element trees)
-- are files under objects/, named by a SHA-256 (a screenshot's is of the PNG the device gave, kept
-- as WebP); the tables hold the hashes.

CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  started TEXT NOT NULL,
  finished TEXT,
  machine TEXT NOT NULL,
  platform TEXT NOT NULL,
  result TEXT, -- 'ok' | 'failed' | 'interrupted'; NULL while running, or when the process died
  pid INTEGER, -- the process that runs it, so a reader can tell a dead run from a live one
  speed TEXT -- the speed profile it ran with (`full`, `fast`…); NULL in runs from before profiles
);

CREATE TABLE IF NOT EXISTS run_commits (
  run TEXT NOT NULL REFERENCES runs (id),
  repo TEXT NOT NULL,
  commit_id TEXT NOT NULL,
  branch TEXT NOT NULL,
  dirty INTEGER NOT NULL,
  PRIMARY KEY (run, repo)
);

CREATE TABLE IF NOT EXISTS flow_runs (
  id INTEGER PRIMARY KEY,
  run TEXT NOT NULL REFERENCES runs (id),
  flow TEXT NOT NULL,
  flow_hash TEXT NOT NULL,
  result TEXT -- 'ok' | 'failed' | 'interrupted'; NULL while running, or when the process died
);

CREATE TABLE IF NOT EXISTS steps (
  flow_run INTEGER NOT NULL REFERENCES flow_runs (id),
  idx INTEGER NOT NULL,
  flow TEXT NOT NULL, -- the flow whose file holds the step (differs with from: and use:)
  target TEXT NOT NULL,
  platform TEXT NOT NULL, -- ios | android | web | backend
  profile TEXT,
  screen TEXT, -- NULL for a step that names no screen
  image TEXT,
  tree TEXT,
  url TEXT, -- a site's address after the step; for a backend step, the request (`GET /path`, `run: <command>`)
  result TEXT NOT NULL, -- ok | failed | not-run
  ms INTEGER NOT NULL,
  error TEXT,
  masks TEXT, -- JSON: the step's mask rectangles in image pixels, [[x, y, w, h], ...]
  replaces TEXT, -- JSON: the step's `replaces:` screen names
  status TEXT, -- what the capture shows: NULL is ok; empty-state | loading | error | auth-wall | not-found
  captured INTEGER, -- 0: the step says `capture: false`, so it has no image or tree on purpose; NULL otherwise
  note TEXT, -- the step's `note:` (one sentence for the viewer); NULL when it has none
  PRIMARY KEY (flow_run, idx)
);

-- Only steps that ran and name a screen are screens.
CREATE TABLE IF NOT EXISTS screens (
  target TEXT NOT NULL,
  name TEXT NOT NULL,
  profile TEXT NOT NULL,
  first_run TEXT NOT NULL,
  last_run TEXT NOT NULL,
  PRIMARY KEY (target, name, profile)
);

-- Written in later blocks.
CREATE TABLE IF NOT EXISTS accepted (
  target TEXT NOT NULL,
  screen TEXT NOT NULL,
  profile TEXT NOT NULL,
  image TEXT NOT NULL,
  tree TEXT,
  accepted_by TEXT NOT NULL,
  at TEXT NOT NULL,
  note TEXT,
  run TEXT, -- the run whose capture was accepted; NULL in rows written before it was kept
  landmarks TEXT -- JSON: the arrival check's selectors taken from it when accepted; NULL in older rows
);

CREATE TABLE IF NOT EXISTS labels (
  target TEXT NOT NULL,
  screen TEXT NOT NULL,
  profile TEXT NOT NULL,
  run_a TEXT NOT NULL,
  run_b TEXT NOT NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('intended', 'bug')),
  reason TEXT NOT NULL,
  labeled_by TEXT NOT NULL,
  at TEXT NOT NULL
);
