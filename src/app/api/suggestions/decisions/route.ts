import { NextRequest, NextResponse } from "next/server";

import { pool } from "@/db";
import { currentSession } from "@/lib/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type Action = "accept" | "reject" | "revise";

export async function GET(request: NextRequest) {
  const current = await currentSession(request);
  if (!current) return NextResponse.json({ error: "Session required." }, { status: 401 });
  const result = await pool.query<{ reply_id: string; action: Action; srs_revision: number }>(
    `SELECT reply_id, action, srs_revision FROM suggestion_decisions
     WHERE session_id = $1 AND run_id = $2`,
    [current.session.id, current.run.id],
  );
  return NextResponse.json({ decisions: result.rows.map((row) => ({
    replyId: row.reply_id, action: row.action, srsRevision: row.srs_revision,
  })) });
}

export async function POST(request: NextRequest) {
  const current = await currentSession(request);
  if (!current) return NextResponse.json({ error: "Session required." }, { status: 401 });
  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > 4096) return NextResponse.json({ error: "Request too large." }, { status: 413 });
  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid request.");
    body = parsed;
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  if (Object.keys(body).some((key) => !["version", "taskRunId", "replyId", "action"].includes(key)) ||
      body.version !== 1 || body.taskRunId !== current.run.id ||
      typeof body.replyId !== "string" || !uuid.test(body.replyId) ||
      !["accept", "reject", "revise"].includes(body.action as string)) {
    return NextResponse.json({ error: "Invalid decision." }, { status: 400 });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // SaveDocument locks this row before making a new snapshot, so the decision
    // always refers to an acknowledged revision at one serialization point.
    await client.query("SELECT id FROM task_runs WHERE id = $1 FOR UPDATE", [current.run.id]);
    const source = await client.query<{ id: string; reply_id: string }>(
      `SELECT id, reply_id FROM assistant_requests
       WHERE session_id = $1 AND run_id = $2 AND reply_id = $3 AND status = 'completed'
       FOR UPDATE`,
      [current.session.id, current.run.id, body.replyId],
    );
    if (!source.rows[0]) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "Suggestion not found." }, { status: 404 });
    }
    const existing = await client.query<{ id: string; action: Action; srs_revision: number }>(
      `SELECT id, action, srs_revision FROM suggestion_decisions WHERE run_id = $1 AND reply_id = $2`,
      [current.run.id, body.replyId],
    );
    if (existing.rows[0]) {
      await client.query("COMMIT");
      if (existing.rows[0].action !== body.action) {
        return NextResponse.json({ error: "Suggestion already decided." }, { status: 409 });
      }
      return NextResponse.json({ decision: {
        id: existing.rows[0].id, replyId: body.replyId, action: existing.rows[0].action,
        srsRevision: existing.rows[0].srs_revision,
      } });
    }
    const revision = await client.query<{ revision: number }>(
      `SELECT revision FROM srs_snapshots WHERE run_id = $1 ORDER BY revision DESC LIMIT 1`,
      [current.run.id],
    );
    const saved = await client.query<{ id: string; action: Action; srs_revision: number }>(
      `INSERT INTO suggestion_decisions (session_id, run_id, request_id, reply_id, action, srs_revision)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, action, srs_revision`,
      [current.session.id, current.run.id, source.rows[0].id, body.replyId,
        body.action, revision.rows[0]?.revision ?? 0],
    );
    await client.query(
      `INSERT INTO study_events (session_id, run_id, event_type, request_id, reply_id, decision_id)
       VALUES ($1, $2, 'suggestion_decision', $3, $4, $5)`,
      [current.session.id, current.run.id, source.rows[0].id, body.replyId, saved.rows[0].id],
    );
    await client.query("COMMIT");
    return NextResponse.json({ decision: {
      id: saved.rows[0].id, replyId: body.replyId, action: saved.rows[0].action,
      srsRevision: saved.rows[0].srs_revision,
    } }, { status: 201 });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Unable to record suggestion decision", error);
    return NextResponse.json({ error: "Decision could not be saved." }, { status: 503 });
  } finally {
    client.release();
  }
}
