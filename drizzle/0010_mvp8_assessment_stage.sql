ALTER TABLE "task_runs" DROP CONSTRAINT "task_runs_stage_check";
--> statement-breakpoint
ALTER TABLE "task_runs" ADD CONSTRAINT "task_runs_stage_check"
  CHECK ("stage" IN ('srs', 'assessment'));
--> statement-breakpoint
ALTER TABLE "study_events" DROP CONSTRAINT "study_events_event_type_check";
--> statement-breakpoint
ALTER TABLE "study_events" ADD CONSTRAINT "study_events_event_type_check"
  CHECK ("event_type" IN ('session_started', 'user_message', 'assistant_message', 'suggestion_decision', 'srs_submitted', 'assessment_started'));
