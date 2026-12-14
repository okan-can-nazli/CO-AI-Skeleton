import "server-only";

import { randomUUID } from "node:crypto";
import { pool } from "@/db";
import { fakeProvider } from "@/lib/assistant-provider";
import { ASSISTANT_RATE_PER_MINUTE, ASSISTANT_TIMEOUT_MS } from "@/lib/assistant-config";
import { selectC3Scaffold, type C3Scaffold, type HintLevel } from "@/lib/c3-policy";
const MAX_REPLY_RESERVATION = 2_048;

type Message = { id: string; role: "user" | "assistant"; text: string; timestamp: string };
type StoredRequest = {
  id: string; session_id: string; run_id: string; client_message_id: string; text: string;
  status: string; reply_id: string | null; reply_text: string | null;
  failure_code: string | null; provider_calls: number; created_at: Date; completed_at: Date | null;
  requested_hint_level: number | null;
};

const userMessage = (row: StoredRequest): Message => ({
  id: row.id, role: "user", text: row.text, timestamp: row.created_at.toISOString(),
});
const assistantMessage = (row: StoredRequest): Message | null => row.reply_id && row.reply_text && row.completed_at ? {
  id: row.reply_id, role: "assistant", text: row.reply_text,
  timestamp: row.completed_at.toISOString(),
} : null;
const outcome = (row: StoredRequest) => ({
  userMessage: userMessage(row),
  ...(assistantMessage(row) ? { assistantMessage: assistantMessage(row) } : {}),
  ...(row.failure_code ? { error: { code: row.failure_code, message: "Assistant unavailable. Please retry with a new message request." } } : {}),
});

export async function sendAssistantMessage(input: {
  sessionId: string; runId: string; model: string; messageBudget: number; tokenBudget: number;
  clientMessageId: string; text: string; directAnswer: boolean; hintLevel?: HintLevel;
}) {
  const client = await pool.connect();
  let row: StoredRequest;
  let scaffold: C3Scaffold | null = null;
  try {
    await client.query("BEGIN");
    // Serializes quota accounting for concurrent requests from the same session.
    await client.query("SELECT id FROM participant_sessions WHERE id = $1 FOR UPDATE", [input.sessionId]);
    const existing = await client.query<StoredRequest>(
      "SELECT * FROM assistant_requests WHERE run_id = $1 AND client_message_id = $2",
      [input.runId, input.clientMessageId],
    );
    if (existing.rows[0]) {
      row = existing.rows[0];
      await client.query("COMMIT");
      if (row.text !== input.text || row.requested_hint_level !== (input.directAnswer ? null : input.hintLevel ?? 1)) {
        return { httpStatus: 409, body: { error: { code: "REQUEST_ID_CONFLICT", message: "Request ID already used." } } };
      }
      const httpStatus = row.status === "pending" ? 202 : row.status === "completed" ? 200 : row.status === "budget_exceeded" ? 429 : 503;
      return { httpStatus, body: row.status === "budget_exceeded" ? {
        ...outcome(row), error: { code: "BUDGET_EXCEEDED", message: "Assistant budget exhausted." },
      } : outcome(row) };
    }

    const rate = await client.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM assistant_requests WHERE session_id = $1 AND created_at > now() - interval '1 minute'",
      [input.sessionId],
    );
    if (Number(rate.rows[0].count) >= ASSISTANT_RATE_PER_MINUTE) {
      await client.query("COMMIT");
      return { httpStatus: 429, body: { error: { code: "RATE_LIMITED", message: "Please wait before sending another message." } } };
    }

    const usage = await client.query<{ messages: string; tokens: string }>(
      `SELECT count(*) FILTER (WHERE status <> 'budget_exceeded')::text AS messages,
              coalesce(sum(reserved_tokens), 0)::text AS tokens
       FROM assistant_requests WHERE session_id = $1`, [input.sessionId],
    );
    // Reserve a fixed output allowance before any provider call. It is the same for C2 and C3.
    const reservation = Math.ceil([...input.text].length / 4) + MAX_REPLY_RESERVATION;
    const overBudget = Number(usage.rows[0].messages) >= input.messageBudget ||
      Number(usage.rows[0].tokens) + reservation > input.tokenBudget;
    if (!input.directAnswer) {
      const run = await client.query<{ plan: string }>("SELECT plan FROM task_runs WHERE id = $1", [input.runId]);
      scaffold = selectC3Scaffold(input.text, Boolean(run.rows[0]?.plan.trim()), input.hintLevel ?? 1);
    }
    const inserted = await client.query<StoredRequest>(
      `INSERT INTO assistant_requests
       (session_id, run_id, client_message_id, text, status, provider_calls, reserved_tokens,
        requested_hint_level, c3_rule, c3_scaffold_type, c3_request_classification,
        c3_plan_present, c3_verification_prompt, c3_fallback_level)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING *`,
      [input.sessionId, input.runId, input.clientMessageId, input.text,
        overBudget ? "budget_exceeded" : "pending", overBudget ? 0 : 1,
        overBudget ? 0 : reservation, input.directAnswer ? null : input.hintLevel ?? 1,
        scaffold?.rule ?? null, scaffold?.scaffoldType ?? null,
        scaffold?.requestClassification ?? null, scaffold?.planPresent ?? null,
        scaffold?.verificationPrompt ?? null, scaffold?.fallbackLevel ?? null],
    );
    row = inserted.rows[0];
    await client.query(
      `INSERT INTO study_events (session_id, run_id, event_type, request_id)
       VALUES ($1, $2, 'user_message', $3)`,
      [input.sessionId, input.runId, row.id],
    );
    await client.query("COMMIT");
    if (overBudget) return { httpStatus: 429, body: {
      ...outcome(row), error: { code: "BUDGET_EXCEEDED", message: "Assistant budget exhausted." },
    } };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error("TIMEOUT")), ASSISTANT_TIMEOUT_MS);
  let reply: string | null = null;
  let failure: string | null = null;
  try {
    const result = await fakeProvider.generate({ text: input.text, model: input.model,
      directAnswer: input.directAnswer, scaffold, signal: controller.signal });
    if (controller.signal.aborted) throw controller.signal.reason;
    if (result.status !== "completed" || !result.text.trim()) throw new Error("INVALID_REPLY");
    reply = result.text;
  } catch (error) {
    failure = controller.signal.aborted ? "PROVIDER_TIMEOUT" :
      error instanceof Error && error.message === "INVALID_REPLY" ? "INVALID_REPLY" : "PROVIDER_FAILURE";
  } finally {
    clearTimeout(timeout);
  }

  const completion = await pool.connect();
  try {
    await completion.query("BEGIN");
    const updated = await completion.query<StoredRequest>(
      `UPDATE assistant_requests SET status = $2, reply_id = $3, reply_text = $4,
         failure_code = $5, completed_at = now() WHERE id = $1 RETURNING *`,
      [row.id, failure ? "failed" : "completed", reply ? randomUUID() : null, reply, failure],
    );
    row = updated.rows[0];
    if (row.reply_id) {
      await completion.query(
        `INSERT INTO study_events (session_id, run_id, event_type, request_id, reply_id)
         VALUES ($1, $2, 'assistant_message', $3, $4)`,
        [input.sessionId, input.runId, row.id, row.reply_id],
      );
    }
    await completion.query("COMMIT");
  } catch (error) {
    await completion.query("ROLLBACK");
    throw error;
  } finally {
    completion.release();
  }
  return { httpStatus: failure ? 503 : 201, body: outcome(row) };
}
