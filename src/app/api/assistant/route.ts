import { NextRequest, NextResponse } from "next/server";

import { currentSession } from "@/lib/session";
import { sendAssistantMessage } from "@/lib/assistant";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest) {
  const current = await currentSession(request);
  if (!current) return NextResponse.json({ error: { code: "SESSION_REQUIRED", message: "Session required." } }, { status: 401 });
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
  if (Object.keys(body).some((key) => !["version", "taskRunId", "clientMessageId", "text"].includes(key)) ||
      body.version !== 1 || body.taskRunId !== current.run.id ||
      typeof body.clientMessageId !== "string" || !uuid.test(body.clientMessageId) ||
      typeof body.text !== "string" || body.text.length < 1 || body.text.length > 4_000 ||
      !body.text.trim()) {
    return NextResponse.json({ error: { code: "INVALID_REQUEST", message: "Invalid assistant request." } }, { status: 400 });
  }
  try {
    const result = await sendAssistantMessage({
      sessionId: current.session.id, runId: current.run.id, model: current.run.modelConfig,
      messageBudget: current.run.assistantMessageBudget,
      tokenBudget: current.run.assistantTokenBudget,
      clientMessageId: body.clientMessageId, text: body.text,
    });
    return NextResponse.json(result.body, { status: result.httpStatus });
  } catch (error) {
    console.error("Assistant request failed", error);
    return NextResponse.json({ error: { code: "TEMPORARY_FAILURE", message: "Assistant unavailable. Please retry." } }, { status: 503 });
  }
}
