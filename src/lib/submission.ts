import "server-only";

import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { srsSnapshots, srsSubmissions, studyEvents, taskRuns } from "@/db/schema";

export async function submitSrs(runId: string, sessionId: string) {
  return db.transaction(async (tx) => {
    const run = (await tx.select().from(taskRuns).where(and(
      eq(taskRuns.id, runId), eq(taskRuns.sessionId, sessionId),
    )).for("update").limit(1))[0];
    if (!run || (run.stage !== "srs" && run.stage !== "assessment")) throw new Error("TASK_NOT_FOUND");

    const existing = (await tx.select().from(srsSubmissions)
      .where(eq(srsSubmissions.runId, runId)).limit(1))[0];
    if (existing) return { receipt: existing.receipt, submittedAt: existing.submittedAt.toISOString() };

    const latest = (await tx.select().from(srsSnapshots)
      .where(eq(srsSnapshots.runId, runId)).orderBy(desc(srsSnapshots.revision)).limit(1))[0];
    if (!latest) throw new Error("DOCUMENT_NOT_SAVED");

    const finalSnapshot = (await tx.insert(srsSnapshots).values({
      documentId: latest.documentId,
      runId,
      revision: latest.revision + 1,
      contentHash: latest.contentHash,
      content: latest.content,
    }).returning())[0];
    const submission = (await tx.insert(srsSubmissions).values({
      runId, snapshotId: finalSnapshot.id, receipt: randomUUID(),
    }).returning())[0];
    await tx.insert(studyEvents).values({ sessionId, runId, eventType: "srs_submitted" });
    return { receipt: submission.receipt, submittedAt: submission.submittedAt.toISOString() };
  });
}
