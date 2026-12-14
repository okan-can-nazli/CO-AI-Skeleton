CREATE TABLE "srs_snapshots" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "document_id" uuid NOT NULL REFERENCES "srs_documents"("id") ON DELETE CASCADE,
  "run_id" uuid NOT NULL REFERENCES "task_runs"("id") ON DELETE CASCADE,
  "revision" integer NOT NULL,
  "content_hash" text NOT NULL,
  "content" text NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX "srs_snapshots_run_revision_unique" ON "srs_snapshots" ("run_id", "revision");
