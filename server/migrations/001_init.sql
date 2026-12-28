CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL,
  data TEXT NOT NULL,
  changed_by TEXT,
  changed_at TEXT
);
INSERT INTO settings (id, version, data) VALUES (1, 1, '{}');

CREATE TABLE provider_keys (
  provider TEXT PRIMARY KEY,
  iv BLOB NOT NULL,
  tag BLOB NOT NULL,
  ciphertext BLOB NOT NULL,
  last4 TEXT NOT NULL
);

CREATE TABLE model_prices (
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (provider, model)
);

CREATE TABLE products (
  name TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  account TEXT NOT NULL,
  product TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  started_at TEXT NOT NULL,
  duration_seconds INTEGER,
  end_reason TEXT
);

CREATE TABLE usage_events (
  session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  day TEXT NOT NULL,
  at TEXT NOT NULL,
  audio_in INTEGER NOT NULL,
  text_in INTEGER NOT NULL,
  audio_cached INTEGER NOT NULL,
  text_cached INTEGER NOT NULL,
  audio_out INTEGER NOT NULL,
  text_out INTEGER NOT NULL,
  cost_usd REAL NOT NULL,
  PRIMARY KEY (session_id, seq)
);
CREATE INDEX usage_events_day ON usage_events (day);
