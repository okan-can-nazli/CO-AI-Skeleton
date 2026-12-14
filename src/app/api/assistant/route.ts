import { NextRequest, NextResponse } from "next/server";

import { currentSession } from "@/lib/session";
import { sendAssistantMessage } from "@/lib/assistant";
import { pool } from "@/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  const current = await currentSession(request);
  if (!current) return NextResponse.json({ error: { code: "SESSION_REQUIRED", message: "Session required." } }, { status: 401 });
  if (current.run.stage === "assessment") {
    return NextResponse.json({ error: { code: "ASSESSMENT_AI_DISABLED", message: "Assistant is unavailable during assessment." } }, { status: 403 });
  }
  const result = await pool.query<{
    id: string; text: string; created_at: Date; reply_id: string | null;
    reply_text: string | null; completed_at: Date | null;
  }>(`SELECT id, text, created_at, reply_id, reply_text, completed_at
      FROM assistant_requests WHERE session_id = $1 AND run_id = $2 ORDER BY created_at, id`,
    [current.session.id, current.run.id]);
  return NextResponse.json({ messages: result.rows.flatMap((row) => [
    { id: row.id, role: "user", text: row.text, timestamp: row.created_at.toISOString() },
    ...(row.reply_id && row.reply_text && row.completed_at ? [{
      id: row.reply_id, role: "assistant", text: row.reply_text,
      timestamp: row.completed_at.toISOString(),
    }] : []),
  ]) });
}

export async function POST(request: NextRequest) {
  const current = await currentSession(request);
  if (!current) return NextResponse.json({ error: { code: "SESSION_REQUIRED", message: "Session required." } }, { status: 401 });
  if (current.run.stage === "assessment") {
    return NextResponse.json({ error: { code: "ASSESSMENT_AI_DISABLED", message: "Assistant is unavailable during assessment." } }, { status: 403 });
  }
  if (current.session.condition === "C2" && current.run.policyVersion !== "synthetic-c2-v1") {
    return NextResponse.json({ error: { code: "POLICY_UNAVAILABLE", message: "Assistant policy unavailable." } }, { status: 503 });
  }
  if (current.session.condition === "C3" && current.run.policyVersion !== "synthetic-c3-v1") {
    return NextResponse.json({ error: { code: "POLICY_UNAVAILABLE", message: "Assistant policy unavailable." } }, { status: 503 });
  }
  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > 65_536) {
    return NextResponse.json({ error: { code: "INVALID_REQUEST", message: "Request too large." } }, { status: 413 });
  }
  let body: Record<string, unknown>;
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("INVALID_REQUEST");
    body = value;
  } catch {
    return NextResponse.json({ error: { code: "INVALID_REQUEST", message: "Invalid request." } }, { status: 400 });
  }
  if (Object.keys(body).some((key) => !["version", "taskRunId", "clientMessageId", "text", "hintLevel"].includes(key)) ||
      body.version !== 1 || body.taskRunId !== current.run.id ||
      typeof body.clientMessageId !== "string" || !uuid.test(body.clientMessageId) ||
      typeof body.text !== "string" || body.text.length < 1 || body.text.length > 4_000 ||
      !body.text.trim() ||
      (current.session.condition === "C2" && body.hintLevel !== undefined) ||
      (body.hintLevel !== undefined && current.session.condition === "C3" &&
        body.hintLevel !== 0 && body.hintLevel !== 1 && body.hintLevel !== 2)) {
    return NextResponse.json({ error: { code: "INVALID_REQUEST", message: "Invalid assistant request." } }, { status: 400 });
  }
  try {
    const result = await sendAssistantMessage({
      sessionId: current.session.id, runId: current.run.id, model: current.run.modelConfig,
      messageBudget: current.run.assistantMessageBudget,
      tokenBudget: current.run.assistantTokenBudget,
      clientMessageId: body.clientMessageId, text: body.text,
      directAnswer: current.session.condition === "C2",
      hintLevel: current.session.condition === "C3" ? body.hintLevel as 0 | 1 | 2 | undefined : undefined,
    });
    return NextResponse.json(result.body, { status: result.httpStatus });
  } catch (error) {
    console.error("Assistant request failed", error);
    return NextResponse.json({ error: { code: "TEMPORARY_FAILURE", message: "Assistant unavailable. Please retry." } }, { status: 503 });
  }
}
