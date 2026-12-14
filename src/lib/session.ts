import "server-only";

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import type { NextRequest } from "next/server";

import { db } from "@/db";
import { participantSessions, studyEvents, studyTokens, taskRuns, tasks } from "@/db/schema";
import { STUDENT_SRS_TEMPLATE } from "@/lib/srs-template";
import { ASSISTANT_MESSAGE_BUDGET, ASSISTANT_TOKEN_BUDGET } from "@/lib/assistant-config";

export const SESSION_COOKIE = "coai_session";
export const NOTICE_VERSION = "synthetic-notice-v1";
export const NOTICE_TEXT = "This is a synthetic internal test. Do not enter personal information or real study data.";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export const hashToken = hash;

export async function startSession(token: string, acknowledged: boolean, noticeVersion: string, requestedCondition?: string) {
  if (!acknowledged || noticeVersion !== NOTICE_VERSION) throw new Error("NOTICE_REQUIRED");
  if (requestedCondition && requestedCondition !== "C2" && requestedCondition !== "C3") {
    throw new Error("INVALID_CONDITION");
  }
  if (requestedCondition && process.env.INTERNAL_TEST_MODE !== "true") {
    throw new Error("CONDITION_NOT_ALLOWED");
  }

  const secret = randomBytes(32).toString("base64url");
  const result = await db.transaction(async (tx) => {
    const tokenRow = (await tx.select().from(studyTokens)
      .where(eq(studyTokens.tokenHash, hash(token.trim()))).for("update").limit(1))[0];
    if (!tokenRow) throw new Error("INVALID_TOKEN");
    const used = (await tx.select({ id: participantSessions.id }).from(participantSessions)
      .where(eq(participantSessions.tokenId, tokenRow.id)).limit(1))[0];
    if (used) throw new Error("TOKEN_USED");
    const task = (await tx.select().from(tasks).where(eq(tasks.id, tokenRow.taskId)).limit(1))[0];
    if (!task) throw new Error("TASK_NOT_FOUND");
    const condition = requestedCondition ?? tokenRow.condition;
    const session = (await tx.insert(participantSessions).values({
      secretHash: hash(secret), tokenId: tokenRow.id, participantId: randomUUID(),
      condition, noticeVersion: NOTICE_VERSION, noticeAcceptedAt: new Date(),
    }).returning())[0];
    const run = (await tx.insert(taskRuns).values({
      sessionId: session.id, taskId: task.id, protocolVersion: "synthetic-protocol-v1",
      scenario: task.scenario, templateId: STUDENT_SRS_TEMPLATE.templateId,
      templateVersion: STUDENT_SRS_TEMPLATE.version,
      policyVersion: condition === "C2" ? "synthetic-c2-v1" : "synthetic-c3-v1",
      modelConfig: "fake-ai-v1", stage: "srs", taskOrder: 1,
      assistantMessageBudget: ASSISTANT_MESSAGE_BUDGET,
      assistantTokenBudget: ASSISTANT_TOKEN_BUDGET,
    }).returning())[0];
    await tx.insert(studyEvents).values({ sessionId: session.id, runId: run.id, eventType: "session_started" });
    return { session, run };
  });
  return { ...result, secret };
}

export async function currentSession(request: NextRequest) {
  const secret = request.cookies.get(SESSION_COOKIE)?.value;
  if (!secret) return null;
  const session = (await db.select().from(participantSessions)
    .where(eq(participantSessions.secretHash, hash(secret))).limit(1))[0];
  if (!session) return null;
  const run = (await db.select().from(taskRuns)
    .where(eq(taskRuns.sessionId, session.id)).orderBy(desc(taskRuns.taskOrder)).limit(1))[0];
  if (!run || (run.stage !== "srs" && run.stage !== "assessment")) return null;
  return { session, run };
}
