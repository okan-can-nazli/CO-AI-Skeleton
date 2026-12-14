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
  try {
    await client.query("DELETE FROM srs_documents");
  } finally { await client.end(); }
});

test("MVP-2 autosaves after inactivity, spaces autosaves, and skips an identical hash", async ({ page }) => {
  const client = await database();
  try {
    await page.goto("/");
    const runId = (await (await page.request.get("/api/workspace")).json()).taskRun.id as string;
    const editor = page.getByTestId("section-editor");
    await editor.fill("Synthetic first revision");
    await page.waitForTimeout(2_000);
    expect((await client.query("SELECT count(*)::int AS n FROM srs_snapshots WHERE run_id = $1", [runId])).rows[0].n).toBe(0);
    await expect(page.getByTestId("acknowledged-revision")).toHaveText("Acknowledged revision 1", { timeout: 10_000 });
    const first = await client.query("SELECT revision, content_hash, created_at FROM srs_snapshots WHERE run_id = $1", [runId]);
    expect(first.rows).toHaveLength(1);

    await editor.fill("Synthetic second revision");
    await page.waitForTimeout(6_000);
    expect((await client.query("SELECT count(*)::int AS n FROM srs_snapshots WHERE run_id = $1", [runId])).rows[0].n).toBe(1);
    await expect(page.getByTestId("acknowledged-revision")).toHaveText("Acknowledged revision 2", { timeout: 15_000 });
    const snapshots = await client.query("SELECT revision, content_hash, created_at FROM srs_snapshots WHERE run_id = $1 ORDER BY revision", [runId]);
    expect(snapshots.rows).toHaveLength(2);
    expect(snapshots.rows[0].content_hash).not.toBe(snapshots.rows[1].content_hash);
    expect(+snapshots.rows[1].created_at - +snapshots.rows[0].created_at).toBeGreaterThanOrEqual(14_500);

    await page.getByRole("button", { name: "Save document" }).click();
    await expect(page.getByTestId("save-status")).toHaveText("Saved to database");
    expect((await client.query("SELECT count(*)::int AS n FROM srs_snapshots WHERE run_id = $1", [runId])).rows[0].n).toBe(2);
  } finally { await client.end(); }
});

test("MVP-2 restores acknowledged content and distinguishes recovered unsent text after failure", async ({ page }) => {
  const client = await database();
  try {
    await page.goto("/");
    const editor = page.getByTestId("section-editor");
    await editor.fill("Synthetic acknowledged version");
    await page.getByRole("button", { name: "Save document" }).click();
    await expect(page.getByTestId("acknowledged-revision")).toHaveText("Acknowledged revision 1");

    await client.query(`CREATE FUNCTION mvp2_fail_srs_save() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'synthetic save failure'; END; $$`);
    await client.query(`CREATE TRIGGER mvp2_fail_srs_save BEFORE UPDATE ON srs_documents
      FOR EACH ROW EXECUTE FUNCTION mvp2_fail_srs_save()`);
    await editor.fill("Synthetic unsent version");
    await page.getByRole("button", { name: "Save document" }).click();
    await expect(page.getByTestId("save-status")).toHaveText("Save failed");
    await page.reload();
    await expect(page.getByTestId("recovery-notice")).toContainText("Recovered unsent changes");
    await expect(page.getByTestId("section-editor")).toHaveValue("Synthetic unsent version");
    await expect(page.getByTestId("save-status")).toHaveText("Unsaved changes");
    await page.getByRole("button", { name: "Restore acknowledged version" }).click();
    await expect(page.getByTestId("section-editor")).toHaveValue("Synthetic acknowledged version");
  } finally {
    await client.query("DROP TRIGGER IF EXISTS mvp2_fail_srs_save ON srs_documents");
    await client.query("DROP FUNCTION IF EXISTS mvp2_fail_srs_save()");
    await client.end();
  }
});

test("MVP-2 restores the acknowledged plan and retains unsent plan edits in the session", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Task brief" }).click();
  const plan = page.getByTestId("optional-plan");
  await plan.fill("Synthetic acknowledged plan");
  await page.getByRole("button", { name: "Save plan" }).click();
  await expect(page.getByRole("status")).toHaveText("Plan saved");
  await plan.fill("Synthetic unsent plan");
  await expect(page.getByRole("status")).toHaveText("Unsent plan changes");
  await page.reload();
  await page.getByRole("button", { name: "Task brief" }).click();
  await expect(plan).toHaveValue("Synthetic unsent plan");
  await expect(page.getByRole("status")).toHaveText("Recovered unsent plan changes");
});
