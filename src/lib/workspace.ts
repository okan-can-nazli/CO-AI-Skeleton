import "server-only";

import { createHash } from "node:crypto";
import { asc, and, desc, eq } from "drizzle-orm";

import { db } from "@/db";
import {
  srsDocuments,
  srsRequirements,
  srsSectionResponses,
  srsSnapshots,
  srsSubmissions,
  taskRuns,
  tasks,
} from "@/db/schema";
import { STUDENT_SRS_TEMPLATE } from "@/lib/srs-template";
import type { DocumentPayload } from "@/lib/validation";

type SectionStatus = "not_started" | "in_progress" | "completed";

function serializeSection(
  content: string,
  requirements: Array<{ internalId: string; code: string; content: string }>,
) {
  return JSON.stringify({ content, requirements });
}

export async function getWorkspace(runId: string) {
  const run = (await db.select().from(taskRuns).where(eq(taskRuns.id, runId)).limit(1))[0];
  if (!run || (run.stage !== "srs" && run.stage !== "assessment")) return null;
  const taskRow = (await db.select().from(tasks).where(eq(tasks.id, run.taskId)).limit(1))[0];
  const task = taskRow ? { ...taskRow, scenario: run.scenario } : null;

  if (!task) {
    return null;
  }

  const publicRun = {
    id: run.id, taskId: run.taskId, stage: run.stage, taskOrder: run.taskOrder,
    protocolVersion: run.protocolVersion, scenario: run.scenario,
    templateId: run.templateId, templateVersion: run.templateVersion,
    policyVersion: run.policyVersion, modelConfig: run.modelConfig, plan: run.plan,
  };
  const documentRows = await db
    .select()
    .from(srsDocuments)
    .where(eq(srsDocuments.runId, run.id))
    .limit(1);
  const document = documentRows[0];
  const snapshot = (await db.select().from(srsSnapshots)
    .where(eq(srsSnapshots.runId, runId)).orderBy(desc(srsSnapshots.revision)).limit(1))[0];
  const submission = (await db.select().from(srsSubmissions)
    .where(eq(srsSubmissions.runId, runId)).limit(1))[0];

  if (!document) {
    return {
      task,
      taskRun: publicRun,
      template: STUDENT_SRS_TEMPLATE,
      document: null,
      acknowledgedRevision: snapshot?.revision ?? 0,
      acknowledgedHash: snapshot?.contentHash ?? null,
      submission: submission ? { receipt: submission.receipt, submittedAt: submission.submittedAt.toISOString() } : null,
      progress: { completed: 0, total: STUDENT_SRS_TEMPLATE.sections.length, percentage: 0 },
    };
  }

  if (
    document.templateId !== STUDENT_SRS_TEMPLATE.templateId ||
    document.templateVersion !== STUDENT_SRS_TEMPLATE.version
  ) {
    throw new Error("The saved document references an unavailable template version.");
  }

  const [sectionRows, requirementRows] = await Promise.all([
    db
      .select()
      .from(srsSectionResponses)
      .where(eq(srsSectionResponses.documentId, document.id)),
    db
      .select()
      .from(srsRequirements)
      .where(eq(srsRequirements.documentId, document.id))
      .orderBy(asc(srsRequirements.position)),
  ]);
  const sectionMap = new Map(sectionRows.map((row) => [row.sectionId, row]));
  const sections = STUDENT_SRS_TEMPLATE.sections.map((definition) => {
    const row = sectionMap.get(definition.sectionId);
    return {
      sectionId: definition.sectionId,
      content: row?.content ?? "",
      status: (row?.status ?? "not_started") as SectionStatus,
    };
  });
  const completed = sections.filter((section) => section.status === "completed").length;

  return {
    task,
    taskRun: publicRun,
    template: STUDENT_SRS_TEMPLATE,
    document: {
      id: document.id,
      templateId: document.templateId,
      templateVersion: document.templateVersion,
      updatedAt: document.updatedAt,
      sections,
      requirements: requirementRows.map((requirement) => ({
        internalId: requirement.id,
        sectionId: requirement.sectionId,
        code: requirement.requirementCode,
        content: requirement.content,
      })),
    },
    acknowledgedRevision: snapshot?.revision ?? 0,
    acknowledgedHash: snapshot?.contentHash ?? null,
    submission: submission ? { receipt: submission.receipt, submittedAt: submission.submittedAt.toISOString() } : null,
    progress: {
      completed,
      total: STUDENT_SRS_TEMPLATE.sections.length,
      percentage: Math.round((completed / STUDENT_SRS_TEMPLATE.sections.length) * 100),
    },
  };
}

export async function saveDocument(taskId: string, runId: string, sessionId: string, payload: DocumentPayload) {
  const content = JSON.stringify({
    templateId: payload.templateId,
    templateVersion: payload.templateVersion,
    sections: [...payload.sections].sort((a, b) => a.sectionId.localeCompare(b.sectionId)),
    requirements: payload.requirements,
  });
  const contentHash = createHash("sha256").update(content).digest("hex");
  await db.transaction(async (tx) => {
    const run = (await tx.select().from(taskRuns).where(and(
      eq(taskRuns.id, runId), eq(taskRuns.sessionId, sessionId), eq(taskRuns.taskId, taskId),
    )).for("update").limit(1))[0];
    if (!run || (run.stage !== "srs" && run.stage !== "assessment")) throw new Error("TASK_NOT_FOUND");
    if ((await tx.select({ id: srsSubmissions.id }).from(srsSubmissions)
      .where(eq(srsSubmissions.runId, runId)).limit(1))[0]) throw new Error("DOCUMENT_LOCKED");
    if (run.templateId !== payload.templateId || run.templateVersion !== payload.templateVersion) {
      throw new Error("TEMPLATE_VERSION_MISMATCH");
    }
    const taskRows = await tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.id, taskId))
      .limit(1);
    if (!taskRows[0]) {
      throw new Error("TASK_NOT_FOUND");
    }

    const latest = (await tx.select().from(srsSnapshots)
      .where(eq(srsSnapshots.runId, runId)).orderBy(desc(srsSnapshots.revision)).limit(1))[0];
    if (latest?.contentHash === contentHash) return;

    let document = (
      await tx
        .select()
        .from(srsDocuments)
        .where(eq(srsDocuments.runId, runId))
        .limit(1)
    )[0];

    if (!document) {
      document = (
        await tx
          .insert(srsDocuments)
          .values({
            taskId,
            runId,
            templateId: payload.templateId,
            templateVersion: payload.templateVersion,
          })
          .returning()
      )[0];
    }

    if (
      !document ||
      document.templateId !== payload.templateId ||
      document.templateVersion !== payload.templateVersion
    ) {
      throw new Error("TEMPLATE_VERSION_MISMATCH");
    }

    const [previousSections, previousRequirements] = await Promise.all([
      tx
        .select()
        .from(srsSectionResponses)
        .where(eq(srsSectionResponses.documentId, document.id)),
      tx
        .select()
        .from(srsRequirements)
        .where(eq(srsRequirements.documentId, document.id))
        .orderBy(asc(srsRequirements.position)),
    ]);
    const previousSectionMap = new Map(previousSections.map((row) => [row.sectionId, row]));

    for (const section of payload.sections) {
      const requirements = payload.requirements.filter(
        (requirement) => requirement.sectionId === section.sectionId,
      );
      const previous = previousSectionMap.get(section.sectionId);
      const previousRequirementData = previousRequirements
        .filter((requirement) => requirement.sectionId === section.sectionId)
        .map((requirement) => ({
          internalId: requirement.id,
          code: requirement.requirementCode,
          content: requirement.content,
        }));
      const changed =
        !previous ||
        serializeSection(previous.content, previousRequirementData) !==
          serializeSection(section.content, requirements);
      const hasContent = section.content.trim().length > 0 || requirements.length > 0;

      let status: SectionStatus = "in_progress";
      if (!hasContent) {
        status = "not_started";
      } else if (previous?.status === "completed" && changed) {
        status = "in_progress";
      } else if (section.status === "completed") {
        status = "completed";
      }

      const completedAt =
        status === "completed"
          ? previous?.status === "completed" && previous.completedAt
            ? previous.completedAt
            : new Date()
          : null;

      await tx
        .insert(srsSectionResponses)
        .values({
          documentId: document.id,
          sectionId: section.sectionId,
          content: section.content,
          status,
          completedAt,
        })
        .onConflictDoUpdate({
          target: [srsSectionResponses.documentId, srsSectionResponses.sectionId],
          set: { content: section.content, status, completedAt },
        });
    }

    await tx.delete(srsRequirements).where(eq(srsRequirements.documentId, document.id));
    if (payload.requirements.length > 0) {
      await tx.insert(srsRequirements).values(
        payload.requirements.map((requirement, position) => ({
          id: requirement.internalId,
          documentId: document.id,
          sectionId: requirement.sectionId,
          requirementCode: requirement.code,
          content: requirement.content,
          position,
        })),
      );
    }

    await tx
      .update(srsDocuments)
      .set({ updatedAt: new Date() })
      .where(eq(srsDocuments.id, document.id));
    await tx.insert(srsSnapshots).values({
      documentId: document.id, runId, revision: (latest?.revision ?? 0) + 1, contentHash, content,
    });
  });

  return getWorkspace(runId);
}
