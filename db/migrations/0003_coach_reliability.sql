-- Backward-compatible Coach reliability & multi-conversation schema.
-- Preserves all existing chat_messages under conversation_id = 'default'.

CREATE TABLE IF NOT EXISTS coach_conversations (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT 'New chat',
  status TEXT NOT NULL DEFAULT 'active', -- active | archived
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS coach_requests (
  request_id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  status TEXT NOT NULL, -- accepted | generating | completed | failed | interrupted
  model_requested TEXT,
  model_used TEXT,
  user_message_id INTEGER,
  assistant_message_id INTEGER,
  error_code TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS coach_tool_calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  tool_name TEXT NOT NULL,
  arguments_json TEXT NOT NULL,
  status TEXT NOT NULL, -- started | completed | failed
  result_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_coach_requests_conv_status
  ON coach_requests(conversation_id, status, updated_at);
CREATE INDEX IF NOT EXISTS idx_coach_tool_calls_req
  ON coach_tool_calls(request_id);

-- Columns added to chat_messages are applied idempotently at runtime by ensureCoachSchema()
-- because SQLite does not support ALTER TABLE ... ADD COLUMN IF NOT EXISTS.
