ALTER TABLE "assistant_requests" ADD COLUMN "requested_hint_level" integer;
ALTER TABLE "assistant_requests" ADD COLUMN "c3_rule" text;
ALTER TABLE "assistant_requests" ADD COLUMN "c3_scaffold_type" text;
ALTER TABLE "assistant_requests" ADD COLUMN "c3_request_classification" text;
ALTER TABLE "assistant_requests" ADD COLUMN "c3_plan_present" boolean;
ALTER TABLE "assistant_requests" ADD COLUMN "c3_verification_prompt" text;
ALTER TABLE "assistant_requests" ADD COLUMN "c3_fallback_level" integer;
ALTER TABLE "assistant_requests" ADD CONSTRAINT "assistant_requests_c3_metadata_check" CHECK (
  ("requested_hint_level" IS NULL AND "c3_rule" IS NULL AND "c3_scaffold_type" IS NULL AND
   "c3_request_classification" IS NULL AND "c3_plan_present" IS NULL AND
   "c3_verification_prompt" IS NULL AND "c3_fallback_level" IS NULL) OR
  ("requested_hint_level" BETWEEN 0 AND 2 AND "c3_rule" IS NOT NULL AND
   "c3_scaffold_type" IS NOT NULL AND "c3_request_classification" IS NOT NULL AND
   "c3_plan_present" IS NOT NULL AND "c3_verification_prompt" IS NOT NULL AND
   "c3_fallback_level" BETWEEN 0 AND 2)
);
