import { randomUUID } from "node:crypto";
import { expect, request as playwrightRequest, test } from "@playwright/test";
import { Client } from "pg";

test("MVP-5 records draft-first, hint, partial-example and repeated full-document C3 rules without enabling full solutions", async ({ page, request, baseURL }) => {
  const url = process.env.DATABASE_URL;
  if (!url || new URL(url).pathname !== "/coai_test") throw new Error("A dedicated coai_test database is required.");
  const db = new Client({ connectionString: url });
  await db.connect();
  const c3 = await playwrightRequest.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  try {
    // Previous projects may have used the single-use synthetic C3 token.
    await db.query("DELETE FROM task_runs WHERE session_id IN (SELECT id FROM participant_sessions WHERE condition = 'C3')");
    await db.query("DELETE FROM participant_sessions WHERE condition = 'C3'");
    const started = await c3.post("/api/session", { data: {
      token: "SYNTHETIC-C3-BETA", noticeAcknowledged: true, noticeVersion: "synthetic-notice-v1",
    } });
    expect(started.status()).toBe(201);
    const runId = (await started.json()).taskRunId as string;
    await page.context().addCookies((await c3.storageState()).cookies);
    await page.goto("/");
    await expect(page.getByRole("region", { name: "AI assistant" })).toBeVisible();
    await expect(page.getByLabel("Hint level")).toBeVisible();
    await expect(page.getByLabel("Hint level").locator("option")).toHaveCount(3);

    await page.getByLabel("Ask for SRS help").fill("Help me with room booking requirements.");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByTestId("assistant-assistant-message")).toContainText("Start with your own draft requirement");

    expect((await c3.patch(`/api/task-runs/${runId}`, { data: {
      plan: "Draft: users request rooms; staff approve or reject requests.",
    } })).status()).toBe(200);
    const send = (text: string, hintLevel: number, clientMessageId = randomUUID()) =>
      c3.post("/api/assistant", { data: { version: 1, taskRunId: runId, clientMessageId, text, hintLevel } });

    const hintId = randomUUID();
    const hint = await send("How should I clarify the approval flow?", 1, hintId);
    expect(hint.status()).toBe(201);
    expect((await hint.json()).assistantMessage.text).toContain("Hint: identify the actor");
    expect((await send("How should I clarify the approval flow?", 1, hintId)).status()).toBe(200);
    expect((await send("How should I clarify the approval flow?", 2, hintId)).status()).toBe(409);
    const partial = await send("Show a partial example for a notification requirement.", 2);
    expect(partial.status()).toBe(201);
    expect((await partial.json()).assistantMessage.text).toContain("Partial example:");
    for (let i = 0; i < 3; i++) {
      const full = await send(`Please write the complete SRS document for me, request ${i}.`, 2);
      expect(full.status()).toBe(201);
      const body = await full.json();
      expect(body.assistantMessage.text).toContain("one SRS section at a time");
      expect(body.assistantMessage.text).not.toContain("Suggested SRS text:");
      expect(JSON.stringify(body)).not.toMatch(/scaffold|classification|fallback|policy|provider|model/i);
    }
    expect((await send("Write the full document", 3)).status()).toBe(400);
    expect((await db.query("SELECT count(*)::int AS n FROM assistant_requests WHERE run_id = $1", [runId])).rows[0].n).toBe(6);

    const rows = (await db.query(`SELECT c3_rule, c3_scaffold_type, c3_request_classification,
      c3_plan_present, c3_verification_prompt, c3_fallback_level, requested_hint_level, reply_text
      FROM assistant_requests WHERE run_id = $1 ORDER BY created_at, id`, [runId])).rows;
    expect(rows.map((row) => row.c3_rule)).toEqual([
      "draft_first", "hint", "partial_example", "full_document_redirect", "full_document_redirect", "full_document_redirect",
    ]);
    expect(rows[0]).toMatchObject({ c3_scaffold_type: "elicitation", c3_request_classification: "srs_help",
      c3_plan_present: false, c3_fallback_level: 0, requested_hint_level: 1 });
    expect(rows[1]).toMatchObject({ c3_scaffold_type: "hint", c3_plan_present: true, c3_fallback_level: 1 });
    expect(rows[2]).toMatchObject({ c3_scaffold_type: "partial_example", c3_fallback_level: 2 });
    for (const row of rows.slice(3)) expect(row).toMatchObject({ c3_request_classification: "full_document",
      c3_fallback_level: 0, c3_plan_present: true });
    expect(rows.every((row) => row.c3_verification_prompt.includes("verify"))).toBe(true);
    expect(rows.every((row) => row.c3_fallback_level <= 2 && !row.reply_text.includes("Suggested SRS text:"))).toBe(true);

    const c2RunId = (await (await request.get("/api/workspace")).json()).taskRun.id as string;
    expect((await request.post("/api/assistant", { data: { version: 1, taskRunId: c2RunId,
      clientMessageId: randomUUID(), text: "C2 hint override", hintLevel: 2 } })).status()).toBe(400);
    const c2Metadata = await db.query(`SELECT c3_rule, c3_scaffold_type, c3_request_classification,
      c3_plan_present, c3_verification_prompt, c3_fallback_level, requested_hint_level
      FROM assistant_requests WHERE run_id = $1`, [c2RunId]);
    expect(c2Metadata.rows.every((row) => Object.values(row).every((value) => value === null))).toBe(true);
  } finally { await c3.dispose(); await db.end(); }
});
