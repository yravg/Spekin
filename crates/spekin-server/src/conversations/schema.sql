-- The tables this server keeps for the `conversations` group when there is no engine database
-- (the parity gate and tests): the engine's own definitions (OpenDesign daemon, Apache-2.0, see
-- NOTICE), without the foreign keys to the engine's projects table, which this database has not.
-- `od/app.sqlite` is never created or changed in shape by this server.
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  title TEXT,
  session_mode TEXT NOT NULL DEFAULT 'design',
  intent_signals_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  applied_plugin_snapshot_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_conv_project ON conversations(project_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  agent_id TEXT,
  agent_name TEXT,
  result_delivery_state TEXT,
  events_json TEXT,
  attachments_json TEXT,
  produced_files_json TEXT,
  trace_object_files_json TEXT,
  feedback_json TEXT,
  pre_turn_file_names_json TEXT,
  session_mode TEXT,
  run_context_json TEXT,
  task_analytics_json TEXT,
  applied_plugin_snapshot_json TEXT,
  telemetry_finalized_at INTEGER,
  started_at INTEGER,
  ended_at INTEGER,
  position INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  run_id TEXT,
  run_status TEXT,
  last_run_event_id TEXT,
  comment_attachments_json TEXT,
  forked_into_json TEXT,
  cancel_origin TEXT,
  FOREIGN KEY(conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, position);

CREATE TABLE IF NOT EXISTS message_event_batches (
  id INTEGER PRIMARY KEY,
  message_id TEXT NOT NULL,
  events_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY(message_id) REFERENCES messages(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_message_event_batches_message ON message_event_batches(message_id, id);

CREATE TABLE IF NOT EXISTS workspace_artifacts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  current_path TEXT,
  kind TEXT NOT NULL,
  mime TEXT,
  current_digest TEXT,
  current_size INTEGER,
  current_mtime INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_workspace_artifacts_live_path
  ON workspace_artifacts(project_id, current_path) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS chat_artifact_snapshots (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  workspace_artifact_id TEXT,
  source_path_at_capture TEXT NOT NULL,
  kind TEXT NOT NULL,
  mime TEXT,
  content_digest TEXT,
  thumbnail_digest TEXT,
  source_size INTEGER,
  source_mtime INTEGER,
  expected_size INTEGER,
  expected_mtime INTEGER,
  expected_digest TEXT,
  temp_key TEXT,
  run_id TEXT,
  media_task_id TEXT,
  capture_state TEXT NOT NULL CHECK (capture_state IN ('pending','ready','failed','orphaned')),
  failure_code TEXT,
  created_at INTEGER NOT NULL,
  ready_at INTEGER,
  motion_preview_json TEXT,
  FOREIGN KEY(workspace_artifact_id) REFERENCES workspace_artifacts(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS message_artifacts (
  message_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  id TEXT NOT NULL UNIQUE,
  snapshot_id TEXT,
  workspace_artifact_id TEXT,
  display_policy TEXT NOT NULL CHECK (display_policy IN
    ('latest_with_static_preview','immutable_snapshot')),
  label_at_capture TEXT NOT NULL,
  kind TEXT NOT NULL,
  html_version_id TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (message_id, ordinal),
  FOREIGN KEY(message_id) REFERENCES messages(id) ON DELETE CASCADE,
  FOREIGN KEY(snapshot_id) REFERENCES chat_artifact_snapshots(id) ON DELETE SET NULL,
  FOREIGN KEY(workspace_artifact_id) REFERENCES workspace_artifacts(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS preview_comments (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  file_path TEXT NOT NULL,
  element_id TEXT NOT NULL,
  selector TEXT NOT NULL,
  label TEXT NOT NULL,
  text TEXT NOT NULL,
  position_json TEXT NOT NULL,
  html_hint TEXT NOT NULL,
  selection_kind TEXT,
  member_count INTEGER,
  pod_members_json TEXT,
  style_json TEXT,
  attachments_json TEXT,
  slide_index INTEGER,
  slide_key INTEGER NOT NULL DEFAULT -1,
  note TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  anchor_state TEXT,
  anchored_version INTEGER,
  author_member_id TEXT,
  last_good_position_json TEXT,
  pin_seq INTEGER,
  pin_seq_confirmed INTEGER NOT NULL DEFAULT 1,
  sort_key REAL,
  author_kind TEXT,
  author_app_user_id TEXT,
  author_display_name TEXT,
  author_key TEXT,
  cloud_revision_seq INTEGER,
  cloud_revision_stream TEXT,
  source_file_id TEXT,
  FOREIGN KEY(conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_preview_comments_conversation_created
  ON preview_comments(project_id, conversation_id, created_at ASC);
