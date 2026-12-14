import { expect, test } from "@playwright/test";
import { Client } from "pg";

async function database() {
  const url = process.env.DATABASE_URL;
  if (!url || new URL(url).pathname !== "/coai_test") throw new Error("A dedicated coai_test database is required.");
  const client = new Client({ connectionString: url });
  await client.connect();
  return client;
}

test.beforeEach(async () => {
  const client = await database();
  try { await client.query("DELETE FROM srs_documents"); }
  finally { await client.end(); }
});

test("MVP-7 previews a saved SRS, requires confirmation, returns one receipt on retry, and locks writes", async ({ page }) => {
  const client = await database();
  try {
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Preview and submit" })).toBeDisabled();
    await page.getByTestId("section-editor").fill("Synthetic final SRS content");
    await page.getByRole("button", { name: "Save document" }).click();
    await expect(page.getByTestId("save-status")).toHaveText("Saved to database");
    const before = await (await page.request.get("/api/workspace")).json();
    const runId = before.taskRun.id as string;
    const taskId = before.task.id as string;

    await page.getByRole("button", { name: "Preview and submit" }).click();
    await expect(page.getByTestId("submission-preview")).toContainText("Synthetic final SRS content");
    await expect(page.getByRole("button", { name: "Confirm submission" })).toBeDisabled();
    await page.getByRole("checkbox", { name: /I confirm/ }).check();
    await page.getByRole("button", { name: "Confirm submission" }).click();
    await expect(page.getByTestId("save-status")).toHaveText("Submitted and locked");
    const first = await (await page.request.get("/api/workspace")).json();
    const receipt = first.submission.receipt as string;
    await expect(page.getByTestId("submission-receipt")).toContainText(receipt);
    await expect(page.getByTestId("section-editor")).toBeDisabled();

    const retry = await page.request.post("/api/submissions", { data: { confirmed: true, runId } });
    expect(retry.ok()).toBeTruthy();
    expect((await retry.json()).receipt).toBe(receipt);
    const refused = await page.request.put(`/api/tasks/${taskId}/document`, {
      data: { templateId: before.template.templateId, templateVersion: before.template.version,
        sections: before.document.sections.map((section: { sectionId: string; content: string; status: string }) =>
          ({ ...section, content: `${section.content} modified` })), requirements: before.document.requirements },
    });
    expect(refused.status()).toBe(409);
    const planRefused = await page.request.patch(`/api/task-runs/${runId}`, { data: { plan: "synthetic edit after submission" } });
    expect(planRefused.status()).toBe(409);

    const counts = await client.query(`SELECT
      (SELECT count(*)::int FROM srs_submissions WHERE run_id = $1) AS submissions,
      (SELECT count(*)::int FROM study_events WHERE run_id = $1 AND event_type = 'srs_submitted') AS events,
      (SELECT count(*)::int FROM srs_snapshots WHERE run_id = $1) AS snapshots`, [runId]);
    expect(counts.rows[0]).toEqual({ submissions: 1, events: 1, snapshots: 2 });
    await page.reload();
    await expect(page.getByTestId("submission-receipt")).toContainText(receipt);
    await expect(page.getByTestId("section-editor")).toHaveValue("Synthetic final SRS content");
  } finally { await client.end(); }
});
