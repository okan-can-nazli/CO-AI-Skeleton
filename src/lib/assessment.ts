import "server-only";

import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { participantSessions, srsSubmissions, studyEvents, taskRuns, tasks } from "@/db/schema";
import { ASSESSMENT_TASK_ID } from "@/lib/assessment-config";
import { STUDENT_SRS_TEMPLATE } from "@/lib/srs-template";

export async function startAssessment(sessionId: string) {
  return db.transaction(async (tx) => {
    // Serialize repeated requests for the same participant before checking for an existing run.
    const session = (await tx.select().from(participantSessions)
      .where(eq(participantSessions.id, sessionId)).for("update").limit(1))[0];
    if (!session) throw new Error("SESSION_REQUIRED");

    const existing = (await tx.select().from(taskRuns).where(and(
      eq(taskRuns.sessionId, sessionId), eq(taskRuns.taskOrder, 2),
    )).limit(1))[0];
    if (existing) return { runId: existing.id, created: false };

    const first = (await tx.select().from(taskRuns).where(and(
      eq(taskRuns.sessionId, sessionId), eq(taskRuns.taskOrder, 1), eq(taskRuns.stage, "srs"),
    )).limit(1))[0];
    if (!first || !(await tx.select({ id: srsSubmissions.id }).from(srsSubmissions)
      .where(eq(srsSubmissions.runId, first.id)).limit(1))[0]) {
      throw new Error("PRIMARY_SUBMISSION_REQUIRED");
    }
    const task = (await tx.select().from(tasks)
      .where(eq(tasks.id, ASSESSMENT_TASK_ID)).limit(1))[0];
    if (!task) throw new Error("ASSESSMENT_TASK_UNAVAILABLE");

    const run = (await tx.insert(taskRuns).values({
      sessionId, taskId: task.id, stage: "assessment", taskOrder: 2,
      protocolVersion: first.protocolVersion, scenario: task.scenario,
      templateId: STUDENT_SRS_TEMPLATE.templateId,
      templateVersion: STUDENT_SRS_TEMPLATE.version,
      policyVersion: "ai-free-v1", modelConfig: "none",
      assistantMessageBudget: 0, assistantTokenBudget: 0,
    }).returning())[0];
    await tx.insert(studyEvents).values({
      sessionId, runId: run.id, eventType: "assessment_started",
    });
    return { runId: run.id, created: true };
  });
}
