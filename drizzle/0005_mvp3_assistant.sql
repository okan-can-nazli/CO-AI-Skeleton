ALTER TABLE "task_runs" ADD COLUMN "assistant_message_budget" integer DEFAULT 100 NOT NULL;
ALTER TABLE "task_runs" ADD COLUMN "assistant_token_budget" integer DEFAULT 50000 NOT NULL;
CREATE TABLE "assistant_requests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "session_id" uuid NOT NULL REFERENCES "participant_sessions"("id") ON DELETE CASCADE,
  "run_id" uuid NOT NULL REFERENCES "task_runs"("id") ON DELETE CASCADE,
  "client_message_id" uuid NOT NULL,
  "text" text NOT NULL,
  "status" text NOT NULL,
  "reply_id" uuid,
  "reply_text" text,
  "failure_code" text,
  "provider_calls" integer DEFAULT 0 NOT NULL,
  "reserved_tokens" integer DEFAULT 0 NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "completed_at" timestamptz
);
CREATE UNIQUE INDEX "assistant_requests_run_client_unique" ON "assistant_requests" ("run_id", "client_message_id");
CREATE INDEX "assistant_requests_session_created_idx" ON "assistant_requests" ("session_id", "created_at");
