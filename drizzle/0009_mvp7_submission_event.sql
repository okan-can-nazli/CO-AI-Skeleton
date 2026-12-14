ALTER TABLE "study_events" DROP CONSTRAINT "study_events_event_type_check";
--> statement-breakpoint
ALTER TABLE "study_events" ADD CONSTRAINT "study_events_event_type_check"
  CHECK ("event_type" IN ('session_started', 'user_message', 'assistant_message', 'suggestion_decision', 'srs_submitted'));
--> statement-breakpoint
CREATE UNIQUE INDEX "study_events_srs_submission_unique" ON "study_events" ("run_id") WHERE "event_type" = 'srs_submitted';
