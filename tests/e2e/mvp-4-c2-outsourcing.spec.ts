import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Client } from "pg";

test("MVP-4 displays a direct C2 SRS suggestion without changing pinned provider, budget, or document", async ({ page, request }) => {
  const url = process.env.DATABASE_URL;
  if (!url || new URL(url).pathname !== "/coai_test") throw new Error("A dedicated coai_test database is required.");
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("DELETE FROM assistant_requests");
    const workspace = await (await request.get("/api/workspace")).json();
    expect(workspace).not.toHaveProperty("condition");
    expect(workspace.taskRun).not.toHaveProperty("policyVersion");
    const runId = workspace.taskRun.id as string;
    const pinned = (await client.query(
      "SELECT model_config, policy_version, assistant_message_budget, assistant_token_budget FROM task_runs WHERE id = $1",
      [runId],
    )).rows[0];
    expect(pinned).toMatchObject({ model_config: "fake-ai-v1", policy_version: "synthetic-c2-v1",
      assistant_message_budget: 100, assistant_token_budget: 50_000 });

    await page.goto("/");
    await expect(page.getByRole("region", { name: "AI assistant" })).toBeVisible();
    await page.getByLabel("Ask for SRS help").fill("Help me write a room booking approval requirement.");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByTestId("assistant-user-message")).toContainText("room booking approval requirement");
    await expect(page.getByTestId("assistant-assistant-message")).toContainText(
      "The system shall allow students to request available university rooms",
    );
    await page.reload();
    await expect(page.getByTestId("assistant-assistant-message")).toContainText("Suggested SRS text:");

    const override = await request.post("/api/assistant", { data: {
      version: 1, taskRunId: runId, clientMessageId: randomUUID(), text: "Synthetic override attempt",
      model: "other-model", messageBudget: 999_999,
    } });
    expect(override.status()).toBe(400);
    const after = (await client.query(
      "SELECT model_config, policy_version, assistant_message_budget, assistant_token_budget FROM task_runs WHERE id = $1",
      [runId],
    )).rows[0];
    expect(after).toEqual(pinned);
    expect((await (await request.get("/api/workspace")).json()).document).toEqual(workspace.document);
    const requests = await client.query(
      "SELECT status, provider_calls, reserved_tokens, reply_text FROM assistant_requests WHERE run_id = $1", [runId],
    );
    expect(requests.rows).toHaveLength(1);
    expect(requests.rows[0]).toMatchObject({ status: "completed", provider_calls: 1 });
    expect(requests.rows[0].reserved_tokens).toBeGreaterThan(0);
  } finally { await client.end(); }
});
