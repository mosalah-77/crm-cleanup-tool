CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  list TEXT NOT NULL,
  kind TEXT NOT NULL,                      -- write | undo
  undo_of TEXT,
  scenario TEXT NOT NULL DEFAULT 'none',   -- none | limit | edit | stop
  status TEXT NOT NULL DEFAULT 'queued',   -- queued | running | stopped | done | expired
  reset_done INTEGER NOT NULL DEFAULT 0,
  scenario_done INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  heartbeat_at TEXT,
  finished_at TEXT
);
CREATE INDEX jobs_status ON jobs (status, created_at);

CREATE TABLE items (                       -- one approved person
  job_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  label TEXT NOT NULL,
  data TEXT NOT NULL,                      -- JSON: members, picks, old and new values per system
  status TEXT NOT NULL DEFAULT 'pending',  -- pending | done | already | changed | failed
  note TEXT,
  at TEXT,
  PRIMARY KEY (job_id, seq)
);

CREATE TABLE logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT NOT NULL,
  at TEXT NOT NULL,
  level TEXT NOT NULL,                     -- info | good | warn | pretend
  text TEXT NOT NULL,
  until TEXT                               -- set while n8n waits out a rate limit
);
CREATE INDEX logs_job ON logs (job_id, id);

CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
