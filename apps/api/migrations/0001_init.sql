CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS emails (
  id TEXT PRIMARY KEY,
  external_message_id TEXT,
  fingerprint TEXT NOT NULL,
  sender_name TEXT,
  sender_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  received_at TEXT NOT NULL,
  status TEXT NOT NULL,
  version INTEGER NOT NULL,
  processing_token TEXT,
  processing_expires_at TEXT,
  last_error_code TEXT,
  last_error_message TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (status IN ('NEW','PROCESSING','NEEDS_REVIEW','REVIEWED','DRAFT_READY','APPROVED','FAILED','ARCHIVED')),
  CHECK (length(subject) BETWEEN 1 AND 300),
  CHECK (length(body) BETWEEN 1 AND 20000)
);

CREATE UNIQUE INDEX IF NOT EXISTS emails_fingerprint_unique ON emails(fingerprint);
CREATE UNIQUE INDEX IF NOT EXISTS emails_external_unique ON emails(external_message_id);
CREATE INDEX IF NOT EXISTS emails_received_idx ON emails(received_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS extractions (
  id TEXT PRIMARY KEY,
  email_id TEXT NOT NULL REFERENCES emails(id),
  revision INTEGER NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  schema_version TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  extraction_json TEXT NOT NULL,
  processing_ms INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (email_id, revision)
);

CREATE TABLE IF NOT EXISTS opportunities (
  id TEXT PRIMARY KEY,
  email_id TEXT NOT NULL UNIQUE REFERENCES emails(id),
  active_extraction_id TEXT NOT NULL REFERENCES extractions(id),
  intent TEXT NOT NULL,
  brand_name TEXT,
  campaign_name TEXT,
  currency TEXT,
  budget_min_minor INTEGER,
  budget_max_minor INTEGER,
  budget_raw TEXT,
  deliverables_json TEXT NOT NULL,
  platforms_json TEXT NOT NULL,
  timeline_json TEXT NOT NULL,
  contact_json TEXT NOT NULL,
  summary TEXT NOT NULL,
  field_evidence_json TEXT NOT NULL,
  provenance_json TEXT NOT NULL,
  missing_fields_json TEXT NOT NULL,
  flags_json TEXT NOT NULL,
  flag_details_json TEXT NOT NULL,
  adjustments_json TEXT NOT NULL,
  priority TEXT NOT NULL,
  priority_score INTEGER NOT NULL,
  priority_reasons_json TEXT NOT NULL,
  acknowledged_missing_json TEXT NOT NULL,
  conflicts_acknowledged INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL,
  reviewed_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS drafts (
  id TEXT PRIMARY KEY,
  email_id TEXT NOT NULL REFERENCES emails(id),
  opportunity_version INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  stale INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  approved_at TEXT,
  approved_by TEXT,
  version INTEGER NOT NULL,
  UNIQUE (email_id, revision)
);

CREATE TABLE IF NOT EXISTS processing_attempts (
  id TEXT PRIMARY KEY,
  email_id TEXT NOT NULL REFERENCES emails(id),
  operation TEXT NOT NULL,
  state TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  error_code TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  provider TEXT NOT NULL,
  request_id TEXT NOT NULL,
  CHECK (operation IN ('EXTRACT','DRAFT')),
  CHECK (state IN ('RUNNING','SUCCESS','FAILURE'))
);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  email_id TEXT NOT NULL REFERENCES emails(id),
  event_type TEXT NOT NULL,
  actor TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  metadata_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS audit_email_idx ON audit_events(email_id, timestamp);
CREATE INDEX IF NOT EXISTS attempts_email_idx ON processing_attempts(email_id, started_at);
