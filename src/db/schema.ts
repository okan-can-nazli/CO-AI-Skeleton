import { sql } from "drizzle-orm";
import { boolean, integer, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

export const tasks = pgTable("tasks", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: text("title").notNull(),
  scenario: text("scenario").notNull(),
});

export const studyTokens = pgTable("study_tokens", {
  id: uuid("id").primaryKey().defaultRandom(),
  tokenHash: text("token_hash").notNull().unique(),
  condition: text("condition").notNull(),
  taskId: uuid("task_id").notNull().references(() => tasks.id),
});

export const participantSessions = pgTable("participant_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  secretHash: text("secret_hash").notNull().unique(),
  tokenId: uuid("token_id").notNull().unique().references(() => studyTokens.id),
  participantId: uuid("participant_id").notNull().unique(),
  condition: text("condition").notNull(),
  noticeVersion: text("notice_version").notNull(),
  noticeAcceptedAt: timestamp("notice_accepted_at", { withTimezone: true, mode: "date" }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const taskRuns = pgTable("task_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id").notNull().references(() => participantSessions.id),
  taskId: uuid("task_id").notNull().references(() => tasks.id),
  stage: text("stage").notNull().default("srs"),
  taskOrder: integer("task_order").notNull().default(1),
  protocolVersion: text("protocol_version").notNull(),
  scenario: text("scenario").notNull(),
  templateId: text("template_id").notNull(),
  templateVersion: text("template_version").notNull(),
  policyVersion: text("policy_version").notNull(),
  modelConfig: text("model_config").notNull(),
  assistantMessageBudget: integer("assistant_message_budget").notNull().default(100),
  assistantTokenBudget: integer("assistant_token_budget").notNull().default(50000),
  plan: text("plan").notNull().default(""),
});

export const assistantRequests = pgTable("assistant_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id").notNull().references(() => participantSessions.id, { onDelete: "cascade" }),
  runId: uuid("run_id").notNull().references(() => taskRuns.id, { onDelete: "cascade" }),
  clientMessageId: uuid("client_message_id").notNull(),
  text: text("text").notNull(),
  status: text("status").notNull(),
  replyId: uuid("reply_id"),
  replyText: text("reply_text"),
  failureCode: text("failure_code"),
  providerCalls: integer("provider_calls").notNull().default(0),
  reservedTokens: integer("reserved_tokens").notNull().default(0),
  requestedHintLevel: integer("requested_hint_level"),
  c3Rule: text("c3_rule"),
  c3ScaffoldType: text("c3_scaffold_type"),
  c3RequestClassification: text("c3_request_classification"),
  c3PlanPresent: boolean("c3_plan_present"),
  c3VerificationPrompt: text("c3_verification_prompt"),
  c3FallbackLevel: integer("c3_fallback_level"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  completedAt: timestamp("completed_at", { withTimezone: true, mode: "date" }),
}, (table) => [uniqueIndex("assistant_requests_run_client_unique").on(table.runId, table.clientMessageId)]);

export const drafts = pgTable(
  "drafts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    content: text("content").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [uniqueIndex("drafts_task_id_unique").on(table.taskId)],
);

export const srsDocuments = pgTable(
  "srs_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    runId: uuid("run_id").references(() => taskRuns.id, { onDelete: "cascade" }),
    templateId: text("template_id").notNull(),
    templateVersion: text("template_version").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [uniqueIndex("srs_documents_run_id_unique").on(table.runId)],
);

export const srsSectionResponses = pgTable(
  "srs_section_responses",
  {
    documentId: uuid("document_id")
      .notNull()
      .references(() => srsDocuments.id, { onDelete: "cascade" }),
    sectionId: text("section_id").notNull(),
    content: text("content").notNull().default(""),
    status: text("status").notNull().default("not_started"),
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [primaryKey({ columns: [table.documentId, table.sectionId] })],
);

export const srsRequirements = pgTable(
  "srs_requirements",
  {
    id: uuid("id").primaryKey(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => srsDocuments.id, { onDelete: "cascade" }),
    sectionId: text("section_id").notNull(),
    requirementCode: text("requirement_code").notNull(),
    content: text("content").notNull(),
    position: integer("position").notNull(),
  },
  (table) => [
    uniqueIndex("srs_requirements_document_code_unique").on(
      table.documentId,
      sql`lower(${table.requirementCode})`,
    ),
  ],
);

export const srsSnapshots = pgTable("srs_snapshots", {
  id: uuid("id").primaryKey().defaultRandom(),
  documentId: uuid("document_id").notNull().references(() => srsDocuments.id, { onDelete: "cascade" }),
  runId: uuid("run_id").notNull().references(() => taskRuns.id, { onDelete: "cascade" }),
  revision: integer("revision").notNull(),
  contentHash: text("content_hash").notNull(),
  content: text("content").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [uniqueIndex("srs_snapshots_run_revision_unique").on(table.runId, table.revision)]);

export const srsSubmissions = pgTable("srs_submissions", {
  id: uuid("id").primaryKey().defaultRandom(),
  runId: uuid("run_id").notNull().unique().references(() => taskRuns.id, { onDelete: "cascade" }),
  snapshotId: uuid("snapshot_id").notNull().unique().references(() => srsSnapshots.id, { onDelete: "cascade" }),
  receipt: uuid("receipt").notNull().unique(),
  submittedAt: timestamp("submitted_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const suggestionDecisions = pgTable("suggestion_decisions", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id").notNull().references(() => participantSessions.id, { onDelete: "cascade" }),
  runId: uuid("run_id").notNull().references(() => taskRuns.id, { onDelete: "cascade" }),
  requestId: uuid("request_id").notNull().references(() => assistantRequests.id, { onDelete: "cascade" }),
  replyId: uuid("reply_id").notNull(),
  action: text("action").notNull(),
  srsRevision: integer("srs_revision").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [uniqueIndex("suggestion_decisions_run_reply_unique").on(table.runId, table.replyId)]);

export const studyEvents = pgTable("study_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id").notNull().references(() => participantSessions.id, { onDelete: "cascade" }),
  runId: uuid("run_id").notNull().references(() => taskRuns.id, { onDelete: "cascade" }),
  eventType: text("event_type").notNull(),
  requestId: uuid("request_id").references(() => assistantRequests.id, { onDelete: "cascade" }),
  replyId: uuid("reply_id"),
  decisionId: uuid("decision_id").references(() => suggestionDecisions.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export type Task = typeof tasks.$inferSelect;
export type Draft = typeof drafts.$inferSelect;
export type SrsDocument = typeof srsDocuments.$inferSelect;
