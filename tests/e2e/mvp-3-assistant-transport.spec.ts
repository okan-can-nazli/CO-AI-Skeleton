import { randomUUID } from "node:crypto";
import { expect, request as playwrightRequest, test } from "@playwright/test";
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
    await client.query("DELETE FROM assistant_requests");
    await client.query("DELETE FROM srs_documents");
  } finally { await client.end(); }
});

test("MVP-3 persists the user message, replays a completed request, and retains the SRS after provider timeout", async ({ page, request }) => {
  test.setTimeout(90_000);
  const client = await database();
  try {
    await page.goto("/");
    await page.getByTestId("section-editor").fill("Synthetic SRS content survives assistant failure");
    await page.getByRole("button", { name: "Save document" }).click();
    await expect(page.getByTestId("save-status")).toHaveText("Saved to database");
    const workspace = await (await request.get("/api/workspace")).json();
    const runId = workspace.taskRun.id as string;
    const send = (clientMessageId: string, text: string) => request.post("/api/assistant", {
      data: { version: 1, taskRunId: runId, clientMessageId, text },
      timeout: 40_000,
    });

    const id = randomUUID();
    const first = await send(id, "Synthetic requirements question");
    expect(first.status()).toBe(201);
    const firstBody = await first.json();
    expect(firstBody.userMessage).toMatchObject({ role: "user", text: "Synthetic requirements question" });
    expect(firstBody.assistantMessage.role).toBe("assistant");
    expect(JSON.stringify(firstBody)).not.toMatch(/model|provider|prompt|policy|secret|metadata/i);
    const replay = await send(id, "Synthetic requirements question");
    expect(replay.status()).toBe(200);
    expect(await replay.json()).toEqual(firstBody);
    expect((await client.query("SELECT provider_calls FROM assistant_requests WHERE run_id = $1 AND client_message_id = $2", [runId, id])).rows[0].provider_calls).toBe(1);
    expect((await send(id, "Different payload")).status()).toBe(409);

    const timeoutId = randomUUID();
    const timedOut = await send(timeoutId, "[synthetic:timeout]");
    expect(timedOut.status()).toBe(503);
    const failure = await timedOut.json();
    expect(failure.userMessage).toMatchObject({ role: "user", text: "[synthetic:timeout]" });
    expect(failure.error.code).toBe("PROVIDER_TIMEOUT");
    expect(failure.assistantMessage).toBeUndefined();
    const stored = await client.query("SELECT status, failure_code, provider_calls FROM assistant_requests WHERE run_id = $1 AND client_message_id = $2", [runId, timeoutId]);
    expect(stored.rows[0]).toMatchObject({ status: "failed", failure_code: "PROVIDER_TIMEOUT", provider_calls: 1 });
    expect((await send(timeoutId, "[synthetic:timeout]")).status()).toBe(503);
    expect((await client.query("SELECT provider_calls FROM assistant_requests WHERE run_id = $1 AND client_message_id = $2", [runId, timeoutId])).rows[0].provider_calls).toBe(1);
    const after = await (await request.get("/api/workspace")).json();
    expect(after.document.sections[0].content).toBe("Synthetic SRS content survives assistant failure");
  } finally { await client.end(); }
});

test("MVP-3 enforces 20 requests per minute and equal frozen C2/C3 budgets", async ({ request, baseURL }) => {
  test.setTimeout(90_000);
  const client = await database();
  const c3 = await playwrightRequest.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  try {
    const c2Run = (await (await request.get("/api/workspace")).json()).taskRun;
    const c3Start = await c3.post("/api/session", { data: {
      token: "SYNTHETIC-C3-BETA", noticeAcknowledged: true, noticeVersion: "synthetic-notice-v1",
    } });
    expect(c3Start.status()).toBe(201);
    const c3RunId = (await c3Start.json()).taskRunId as string;
    const budgets = await client.query("SELECT id, assistant_message_budget, assistant_token_budget FROM task_runs WHERE id = ANY($1::uuid[])", [[c2Run.id, c3RunId]]);
    expect(budgets.rows).toHaveLength(2);
    expect(budgets.rows[0].assistant_message_budget).toBe(budgets.rows[1].assistant_message_budget);
    expect(budgets.rows[0].assistant_token_budget).toBe(budgets.rows[1].assistant_token_budget);
    expect(budgets.rows[0].assistant_message_budget).toBe(100);
    expect(budgets.rows[0].assistant_token_budget).toBe(50_000);

    for (let i = 0; i < 20; i++) {
      const response = await request.post("/api/assistant", { data: {
        version: 1, taskRunId: c2Run.id, clientMessageId: randomUUID(), text: `Synthetic rate request ${i}`,
      } });
      expect(response.status()).toBe(201);
    }
    const limited = await request.post("/api/assistant", { data: {
      version: 1, taskRunId: c2Run.id, clientMessageId: randomUUID(), text: "Synthetic rate request 21",
    } });
    expect(limited.status()).toBe(429);
    expect((await limited.json()).error.code).toBe("RATE_LIMITED");
    expect((await client.query("SELECT count(*)::int AS n FROM assistant_requests WHERE run_id = $1", [c2Run.id])).rows[0].n).toBe(20);
  } finally { await c3.dispose(); await client.end(); }
});

test("MVP-3 reports budget exhaustion without changing the SRS", async ({ request }) => {
  const client = await database();
  const workspace = await (await request.get("/api/workspace")).json();
  const runId = workspace.taskRun.id as string;
  try {
    await client.query("UPDATE task_runs SET assistant_message_budget = 1 WHERE id = $1", [runId]);
    const send = (text: string) => request.post("/api/assistant", { data: {
      version: 1, taskRunId: runId, clientMessageId: randomUUID(), text,
    } });
    expect((await send("Synthetic first budget request")).status()).toBe(201);
    const exhausted = await send("Synthetic over-budget request");
    expect(exhausted.status()).toBe(429);
    const body = await exhausted.json();
    expect(body.error.code).toBe("BUDGET_EXCEEDED");
    expect(body.userMessage.text).toBe("Synthetic over-budget request");
    expect((await client.query("SELECT provider_calls FROM assistant_requests WHERE id = $1", [body.userMessage.id])).rows[0].provider_calls).toBe(0);
    expect((await (await request.get("/api/workspace")).json()).document).toEqual(workspace.document);
  } finally {
    await client.query("UPDATE task_runs SET assistant_message_budget = 100 WHERE id = $1", [runId]);
    await client.end();
  }
});
