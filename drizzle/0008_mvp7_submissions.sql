CREATE TABLE "srs_submissions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "run_id" uuid NOT NULL UNIQUE REFERENCES "task_runs"("id") ON DELETE CASCADE,
  "snapshot_id" uuid NOT NULL UNIQUE REFERENCES "srs_snapshots"("id") ON DELETE CASCADE,
  "receipt" uuid NOT NULL UNIQUE,
  "submitted_at" timestamp with time zone DEFAULT now() NOT NULL
);
