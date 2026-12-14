ALTER TABLE "srs_documents" ADD COLUMN "run_id" uuid REFERENCES "task_runs"("id") ON DELETE cascade;
--> statement-breakpoint
DROP INDEX "srs_documents_task_id_unique";
--> statement-breakpoint
CREATE UNIQUE INDEX "srs_documents_run_id_unique" ON "srs_documents" ("run_id");
