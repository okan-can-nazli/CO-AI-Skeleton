CREATE TABLE "suggestion_decisions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "session_id" uuid NOT NULL REFERENCES "participant_sessions"("id") ON DELETE CASCADE,
  "run_id" uuid NOT NULL REFERENCES "task_runs"("id") ON DELETE CASCADE,
  "request_id" uuid NOT NULL REFERENCES "assistant_requests"("id") ON DELETE CASCADE,
  "reply_id" uuid NOT NULL,
  "action" text NOT NULL CHECK ("action" IN ('accept', 'reject', 'revise')),
  "srs_revision" integer NOT NULL CHECK ("srs_revision" >= 0),
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX "suggestion_decisions_run_reply_unique" ON "suggestion_decisions" ("run_id", "reply_id");
--> statement-breakpoint
CREATE TABLE "study_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "session_id" uuid NOT NULL REFERENCES "participant_sessions"("id") ON DELETE CASCADE,
  "run_id" uuid NOT NULL REFERENCES "task_runs"("id") ON DELETE CASCADE,
  "event_type" text NOT NULL CHECK ("event_type" IN ('session_started', 'user_message', 'assistant_message', 'suggestion_decision')),
  "request_id" uuid REFERENCES "assistant_requests"("id") ON DELETE CASCADE,
  "reply_id" uuid,
  "decision_id" uuid REFERENCES "suggestion_decisions"("id") ON DELETE CASCADE,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX "study_events_session_start_unique" ON "study_events" ("session_id") WHERE "event_type" = 'session_started';
CREATE UNIQUE INDEX "study_events_request_type_unique" ON "study_events" ("request_id", "event_type") WHERE "request_id" IS NOT NULL AND "event_type" IN ('user_message', 'assistant_message');
CREATE UNIQUE INDEX "study_events_decision_unique" ON "study_events" ("decision_id") WHERE "decision_id" IS NOT NULL;
