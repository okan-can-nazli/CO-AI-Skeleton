CREATE TABLE "study_tokens" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "token_hash" text NOT NULL UNIQUE,
  "condition" text NOT NULL CHECK ("condition" IN ('C2', 'C3')),
  "task_id" uuid NOT NULL REFERENCES "tasks"("id")
);
--> statement-breakpoint
CREATE TABLE "participant_sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "secret_hash" text NOT NULL UNIQUE,
  "token_id" uuid NOT NULL UNIQUE REFERENCES "study_tokens"("id"),
  "participant_id" uuid NOT NULL UNIQUE,
  "condition" text NOT NULL CHECK ("condition" IN ('C2', 'C3')),
  "notice_version" text NOT NULL,
  "notice_accepted_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "session_id" uuid NOT NULL REFERENCES "participant_sessions"("id"),
  "task_id" uuid NOT NULL REFERENCES "tasks"("id"),
  "stage" text DEFAULT 'srs' NOT NULL CHECK ("stage" IN ('srs')),
  "task_order" integer DEFAULT 1 NOT NULL,
  "protocol_version" text NOT NULL,
  "scenario" text NOT NULL,
  "template_id" text NOT NULL,
  "template_version" text NOT NULL,
  "policy_version" text NOT NULL,
  "model_config" text NOT NULL,
  "plan" text DEFAULT '' NOT NULL,
  UNIQUE ("session_id", "task_order")
);
