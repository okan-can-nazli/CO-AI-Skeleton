import { createHash, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Client } from "pg";

test("MVP-8 authors and submits a separate AI-free assessment while the assistant UI and API are disabled", async ({ page }) => {
  const url = process.env.DATABASE_URL;
  if (!url || new URL(url).pathname !== "/coai_test") throw new Error("A dedicated coai_test database is required.");
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    // The synthetic gamma token is dedicated to this isolated journey.
    const tokenHash = createHash("sha256").update("SYNTHETIC-C2-GAMMA").digest("hex");
    // Remove any prior run of this test without changing the seeded token.
    await db.query("DELETE FROM task_runs WHERE session_id IN (SELECT id FROM participant_sessions WHERE token_id IN (SELECT id FROM study_tokens WHERE token_hash = $1))", [tokenHash]);
    await db.query("DELETE FROM participant_sessions WHERE token_id IN (SELECT id FROM study_tokens WHERE token_hash = $1)", [tokenHash]);

    const started = await page.request.post("/api/session", { data: {
      token: "SYNTHETIC-C2-GAMMA", noticeAcknowledged: true, noticeVersion: "synthetic-notice-v1",
    } });
    expect(started.status()).toBe(201);
    const primaryRunId = (await started.json()).taskRunId as string;
    expect((await page.request.post("/api/assessment")).status()).toBe(409);

    await page.goto("/");
    await expect(page.getByRole("region", { name: "AI assistant" })).toBeVisible();
    await page.getByTestId("section-editor").fill("Synthetic first task SRS");
    await page.getByRole("button", { name: "Save document" }).click();
    await expect(page.getByTestId("save-status")).toHaveText("Saved to database");
    await page.getByRole("button", { name: "Preview and submit" }).click();
    await page.getByRole("checkbox", { name: /I confirm/ }).check();
    await page.getByRole("button", { name: "Confirm submission" }).click();
    await expect(page.getByTestId("submission-receipt")).toBeVisible();

    await page.getByRole("button", { name: "Start AI-free assessment" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Campus Event Registration System" })).toBeVisible();
    const assessment = await (await page.request.get("/api/workspace")).json();
    expect(assessment.taskRun.stage).toBe("assessment");
    expect(assessment.taskRun.taskOrder).toBe(2);
    expect(assessment.taskRun.id).not.toBe(primaryRunId);
    expect(assessment.task.scenario).toContain("campus event registration");
    expect(assessment.document).toBeNull();
    await expect(page.getByRole("region", { name: "AI assistant" })).toHaveCount(0);
    await expect(page.getByLabel("Ask for SRS help")).toHaveCount(0);

    const assistant = await page.request.post("/api/assistant", { data: {
      version: 1, taskRunId: assessment.taskRun.id, clientMessageId: randomUUID(), text: "Write my assessment SRS",
    } });
    expect(assistant.status()).toBe(403);
    expect((await assistant.json()).error.code).toBe("ASSESSMENT_AI_DISABLED");
    expect((await page.request.get("/api/assistant")).status()).toBe(403);
    expect((await db.query("SELECT count(*)::int AS n FROM assistant_requests WHERE run_id = $1", [assessment.taskRun.id])).rows[0].n).toBe(0);
    expect((await page.request.post("/api/assessment")).status()).toBe(200);

    await page.getByTestId("section-editor").fill("Synthetic assessment SRS content");
    await page.getByRole("button", { name: "Save document" }).click();
    await expect(page.getByTestId("save-status")).toHaveText("Saved to database");
    await page.getByRole("button", { name: "Preview and submit" }).click();
    await expect(page.getByTestId("submission-preview")).toContainText("Synthetic assessment SRS content");
    await page.getByRole("checkbox", { name: /I confirm/ }).check();
    await page.getByRole("button", { name: "Confirm submission" }).click();
    await expect(page.getByTestId("submission-receipt")).toBeVisible();
    await expect(page.getByTestId("section-editor")).toBeDisabled();
    await page.reload();
    await expect(page.getByTestId("section-editor")).toHaveValue("Synthetic assessment SRS content");
    await expect(page.getByRole("region", { name: "AI assistant" })).toHaveCount(0);
    const submissions = await db.query("SELECT run_id FROM srs_submissions WHERE run_id = ANY($1::uuid[]) ORDER BY run_id", [[primaryRunId, assessment.taskRun.id]]);
    expect(submissions.rows.map((row) => row.run_id).sort()).toEqual([primaryRunId, assessment.taskRun.id].sort());
  } finally { await db.end(); }
});
