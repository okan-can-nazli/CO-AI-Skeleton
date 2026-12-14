import { randomUUID } from "node:crypto";
import { expect, request as playwrightRequest, test } from "@playwright/test";
import { Client } from "pg";

async function database() {
  const url = process.env.DATABASE_URL;
  if (!url || new URL(url).pathname !== "/coai_test") throw new Error("A dedicated coai_test database is required.");
  const db = new Client({ connectionString: url });
  await db.connect();
  return db;
}

test("MVP-6 records explicit C2 accept, reject and revise decisions with sources and acknowledged SRS revisions", async ({ page, request }) => {
  const db = await database();
  try {
    const workspace = await (await request.get("/api/workspace")).json();
    const runId = workspace.taskRun.id as string;
    await db.query("DELETE FROM assistant_requests WHERE run_id = $1", [runId]);
    await db.query("DELETE FROM srs_documents WHERE run_id = $1", [runId]);
    await page.goto("/");
    const send = async (prompt: string, count: number) => {
      await page.getByLabel("Ask for SRS help").fill(prompt);
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await expect(page.getByTestId("assistant-assistant-message")).toHaveCount(count);
    };
    await send("Suggest a synthetic room booking requirement one.", 1);
    const first = page.getByTestId("assistant-assistant-message").nth(0);
    const copiedText = await first.locator("p.whitespace-pre-wrap").innerText();
    await page.getByTestId("section-editor").fill(copiedText);
    await page.getByRole("button", { name: "Save document" }).click();
    await expect(page.getByTestId("acknowledged-revision")).toHaveText("Acknowledged revision 1");
    expect((await db.query("SELECT count(*)::int AS n FROM suggestion_decisions WHERE run_id = $1", [runId])).rows[0].n).toBe(0);
    await first.getByRole("button", { name: "Reject suggestion" }).click();
    await expect(first.getByTestId("suggestion-decision")).toHaveText("Decision: reject · SRS revision 1");

    await send("Suggest a synthetic room booking requirement two.", 2);
    const second = page.getByTestId("assistant-assistant-message").nth(1);
    await second.getByRole("button", { name: "Accept suggestion" }).click();
    await expect(second.getByTestId("suggestion-decision")).toHaveText("Decision: accept · SRS revision 1");

    await send("Suggest a synthetic room booking requirement three.", 3);
    await page.getByTestId("section-editor").fill("Revised synthetic room booking text.");
    await page.getByRole("button", { name: "Save document" }).click();
    await expect(page.getByTestId("acknowledged-revision")).toHaveText("Acknowledged revision 2");
    const third = page.getByTestId("assistant-assistant-message").nth(2);
    await third.getByRole("button", { name: "Revise suggestion" }).click();
    await expect(third.getByTestId("suggestion-decision")).toHaveText("Decision: revise · SRS revision 2");
    await page.reload();
    await expect(page.getByTestId("suggestion-decision")).toHaveCount(3);

    const sources = (await db.query("SELECT id, reply_id FROM assistant_requests WHERE run_id = $1 ORDER BY created_at, id", [runId])).rows;
    const decisions = (await db.query(
      "SELECT request_id, reply_id, action, srs_revision FROM suggestion_decisions WHERE run_id = $1 ORDER BY created_at, id",
      [runId],
    )).rows;
    expect(decisions).toHaveLength(3);
    expect(decisions.map((row) => [row.action, row.srs_revision])).toEqual([["reject", 1], ["accept", 1], ["revise", 2]]);
    expect(decisions.map((row) => [row.request_id, row.reply_id])).toEqual(sources.map((row) => [row.id, row.reply_id]));
    const retry = { version: 1, taskRunId: runId, replyId: sources[1].reply_id, action: "accept" };
    expect((await request.post("/api/suggestions/decisions", { data: retry })).status()).toBe(200);
    expect((await request.post("/api/suggestions/decisions", { data: { ...retry, action: "reject" } })).status()).toBe(409);
    expect((await request.post("/api/suggestions/decisions", { data: { ...retry, replyId: randomUUID() } })).status()).toBe(404);
    const events = (await db.query(
      "SELECT event_type, request_id, reply_id, decision_id FROM study_events WHERE run_id = $1 ORDER BY created_at, id", [runId],
    )).rows;
    expect(events.filter((row) => row.event_type === "session_started")).toHaveLength(1);
    expect(events.filter((row) => row.event_type === "user_message")).toHaveLength(3);
    expect(events.filter((row) => row.event_type === "assistant_message")).toHaveLength(3);
    expect(events.filter((row) => row.event_type === "suggestion_decision")).toHaveLength(3);
    expect(events.filter((row) => row.event_type === "suggestion_decision").every((row) => row.decision_id)).toBe(true);
  } finally { await db.end(); }
});

test("MVP-6 accepts a C3 suggestion decision only in its own session", async ({ request, baseURL }) => {
  const db = await database();
  const c3 = await playwrightRequest.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  try {
    await db.query("DELETE FROM task_runs WHERE session_id IN (SELECT id FROM participant_sessions WHERE condition = 'C3')");
    await db.query("DELETE FROM participant_sessions WHERE condition = 'C3'");
    const started = await c3.post("/api/session", { data: {
      token: "SYNTHETIC-C3-BETA", noticeAcknowledged: true, noticeVersion: "synthetic-notice-v1",
    } });
    expect(started.status()).toBe(201);
    const runId = (await started.json()).taskRunId as string;
    const reply = await c3.post("/api/assistant", { data: {
      version: 1, taskRunId: runId, clientMessageId: randomUUID(), text: "Help with synthetic room booking flow", hintLevel: 1,
    } });
    expect(reply.status()).toBe(201);
    const replyId = (await reply.json()).assistantMessage.id as string;
    const decision = { version: 1, taskRunId: runId, replyId, action: "revise" };
    expect((await request.post("/api/suggestions/decisions", { data: decision })).status()).toBe(400);
    expect((await c3.post("/api/suggestions/decisions", { data: decision })).status()).toBe(201);
    expect((await c3.get("/api/suggestions/decisions")).ok()).toBe(true);
    const row = (await db.query("SELECT action, srs_revision FROM suggestion_decisions WHERE run_id = $1", [runId])).rows;
    expect(row).toEqual([{ action: "revise", srs_revision: 0 }]);
  } finally { await c3.dispose(); await db.end(); }
});
