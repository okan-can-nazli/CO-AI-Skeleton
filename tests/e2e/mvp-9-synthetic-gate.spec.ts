import { randomUUID } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { Client } from "pg";

type Condition = "C2" | "C3";
type Journey = {
  page: Page;
  condition: Condition;
  runId: string;
  taskId: string;
  replyId: string;
  content: string;
};

async function startJourney(browser: Browser, baseURL: string, condition: Condition): Promise<Journey> {
  const page = await (await browser.newContext({ baseURL })).newPage();
  const token = condition === "C2" ? "SYNTHETIC-C2-ALPHA" : "SYNTHETIC-C3-BETA";
  const started = await page.request.post("/api/session", { data: {
    token, noticeAcknowledged: true, noticeVersion: "synthetic-notice-v1",
  } });
  expect(started.status()).toBe(201);
  expect((await started.json()).condition).toBe(condition);

  const workspace = await (await page.request.get("/api/workspace")).json();
  expect(workspace.condition).toBe(condition);
  expect(workspace.taskRun.stage).toBe("srs");
  expect(workspace.taskRun.modelConfig).toBe("fake-ai-v1");
  expect(workspace.taskRun.policyVersion).toBe(condition === "C2" ? "synthetic-c2-v1" : "synthetic-c3-v1");
  expect(workspace.document).toBeNull();
  const runId = workspace.taskRun.id as string;
  const taskId = workspace.task.id as string;
  const content = `MVP-9 synthetic ${condition} SRS for ${workspace.task.title}`;

  await page.goto("/");
  await expect(page.getByRole("region", { name: "AI assistant" })).toBeVisible();
  await page.getByTestId("section-editor").fill(content);
  await page.getByRole("button", { name: "Save document" }).click();
  await expect(page.getByTestId("save-status")).toHaveText("Saved to database");
  await expect(page.getByTestId("acknowledged-revision")).toHaveText("Acknowledged revision 1");

  if (condition === "C3") {
    await expect(page.getByLabel("Hint level")).toBeVisible();
    await page.getByRole("button", { name: "Task brief" }).click();
    await page.getByTestId("optional-plan").fill("Draft: a student requests equipment and staff record its return.");
    await page.getByRole("button", { name: "Save plan" }).click();
    await expect(page.getByText("Plan saved")).toBeVisible();
  } else {
    await expect(page.getByLabel("Hint level")).toHaveCount(0);
  }
  await page.getByLabel("Ask for SRS help").fill(
    condition === "C2" ? "Suggest a room booking requirement." : "Help clarify my equipment return requirement.",
  );
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const replies = page.getByTestId("assistant-assistant-message");
  const reply = replies.first();
  await expect(replies).toHaveCount(1);
  await expect(reply).toContainText(condition === "C2" ? "Suggested SRS text:" : "Hint: identify the actor");
  if (condition === "C3") await expect(reply).not.toContainText("Suggested SRS text:");
  const decision = condition === "C2" ? "Accept" : "Revise";
  await reply.getByRole("button", { name: `${decision} suggestion` }).click();
  await expect(reply.getByTestId("suggestion-decision")).toHaveText(
    `Decision: ${decision.toLowerCase()} · SRS revision 1`,
  );
  if (condition === "C3") {
    await page.getByLabel("Ask for SRS help").fill("Please write the complete SRS document for me.");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(replies).toHaveCount(2);
    await expect(replies.nth(1)).toContainText("one SRS section at a time");
    await expect(replies.nth(1)).not.toContainText("Suggested SRS text:");
  }

  const requests = await page.request.get("/api/assistant");
  expect(requests.status()).toBe(200);
  const messages = (await requests.json()).messages as { id: string; role: string }[];
  const replyId = messages.find((message) => message.role === "assistant")?.id;
  expect(replyId).toBeTruthy();
  await page.reload();
  await expect(page.getByTestId("section-editor")).toHaveValue(content);
  await expect(page.getByTestId("suggestion-decision")).toHaveCount(1);
  return { page, condition, runId, taskId, replyId: replyId!, content };
}

async function submitAndAssess(journey: Journey) {
  const { page, runId, taskId, condition, content } = journey;
  await page.getByRole("button", { name: "Preview and submit" }).click();
  await expect(page.getByTestId("submission-preview")).toContainText(content);
  await page.getByRole("checkbox", { name: /I confirm/ }).check();
  await page.getByRole("button", { name: "Confirm submission" }).click();
  await expect(page.getByTestId("submission-receipt")).toBeVisible();
  await expect(page.getByTestId("section-editor")).toBeDisabled();
  const primary = await (await page.request.get("/api/workspace")).json();
  const receipt = primary.submission.receipt as string;
  expect(receipt).toBeTruthy();
  const retry = await page.request.post("/api/submissions", { data: { confirmed: true, runId } });
  expect(retry.status()).toBe(200);
  expect((await retry.json()).receipt).toBe(receipt);
  const locked = await page.request.put(`/api/tasks/${taskId}/document`, { data: {
    templateId: primary.template.templateId, templateVersion: primary.template.version,
    sections: primary.document.sections, requirements: primary.document.requirements,
  } });
  expect(locked.status()).toBe(409);

  await page.getByRole("button", { name: "Start AI-free assessment" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Campus Event Registration System" })).toBeVisible();
  const assessment = await (await page.request.get("/api/workspace")).json();
  expect(assessment.condition).toBe(condition);
  expect(assessment.taskRun.stage).toBe("assessment");
  expect(assessment.taskRun.taskOrder).toBe(2);
  expect(assessment.taskRun.id).not.toBe(runId);
  expect(assessment.taskRun.modelConfig).toBe("none");
  expect(assessment.document).toBeNull();
  await expect(page.getByRole("region", { name: "AI assistant" })).toHaveCount(0);
  expect((await page.request.get("/api/assistant")).status()).toBe(403);
  const denied = await page.request.post("/api/assistant", { data: {
    version: 1, taskRunId: assessment.taskRun.id, clientMessageId: randomUUID(),
    text: "Write my synthetic assessment SRS",
  } });
  expect(denied.status()).toBe(403);
  expect((await denied.json()).error.code).toBe("ASSESSMENT_AI_DISABLED");

  const assessmentContent = `MVP-9 synthetic ${condition} AI-free assessment SRS`;
  await page.getByTestId("section-editor").fill(assessmentContent);
  await page.getByRole("button", { name: "Save document" }).click();
  await expect(page.getByTestId("save-status")).toHaveText("Saved to database");
  await page.getByRole("button", { name: "Preview and submit" }).click();
  await expect(page.getByTestId("submission-preview")).toContainText(assessmentContent);
  await page.getByRole("checkbox", { name: /I confirm/ }).check();
  await page.getByRole("button", { name: "Confirm submission" }).click();
  await expect(page.getByTestId("submission-receipt")).toBeVisible();
  await expect(page.getByTestId("section-editor")).toBeDisabled();
  await page.reload();
  await expect(page.getByTestId("section-editor")).toHaveValue(assessmentContent);
  await expect(page.getByRole("region", { name: "AI assistant" })).toHaveCount(0);
  return assessment.taskRun.id as string;
}

test("MVP-9 gates separate synthetic C2 and C3 token-to-assessment journeys, isolation, and AI-free denial", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  if (!baseURL) throw new Error("MVP-9 requires a Playwright baseURL.");
  const url = process.env.DATABASE_URL;
  if (!url || new URL(url).pathname !== "/coai_test") throw new Error("MVP-9 requires the dedicated coai_test database.");
  const db = new Client({ connectionString: url });
  await db.connect();
  const pages: Page[] = [];
  try {
    // Earlier projects consume these single-use tokens; reset sessions, not seeded tasks or token assignments.
    await db.query("DELETE FROM task_runs");
    await db.query("DELETE FROM participant_sessions");
    await db.query("DELETE FROM srs_documents");
    const c2 = await startJourney(browser, baseURL, "C2");
    pages.push(c2.page);
    const c3 = await startJourney(browser, baseURL, "C3");
    pages.push(c3.page);
    expect(c2.runId).not.toBe(c3.runId);
    expect(c2.taskId).not.toBe(c3.taskId);
    expect((await c2.page.request.get(`/api/task-runs/${c3.runId}`)).status()).toBe(404);
    expect((await c3.page.request.get(`/api/task-runs/${c2.runId}`)).status()).toBe(404);
    expect((await c2.page.request.put(`/api/tasks/${c3.taskId}/document`, { data: {
      templateId: "coai-campus-room-srs", templateVersion: "1.0.0", sections: [], requirements: [],
    } })).status()).toBe(404);
    expect((await c3.page.request.post("/api/suggestions/decisions", { data: {
      version: 1, taskRunId: c3.runId, replyId: c2.replyId, action: "accept",
    } })).status()).toBe(404);
    expect((await c2.page.request.post("/api/assistant", { data: {
      version: 1, taskRunId: c3.runId, clientMessageId: randomUUID(), text: "Cross-session prompt",
    } })).status()).toBe(400);
    expect((await c2.page.request.get("/api/workspace")).ok()).toBe(true);
    expect((await (await c2.page.request.get("/api/workspace")).json()).document.sections[0].content).toBe(c2.content);
    expect((await (await c3.page.request.get("/api/workspace")).json()).document.sections[0].content).toBe(c3.content);

    const c2Assessment = await submitAndAssess(c2);
    const c3Assessment = await submitAndAssess(c3);
    expect(c2Assessment).not.toBe(c3Assessment);
    expect((await c2.page.request.get(`/api/task-runs/${c3Assessment}`)).status()).toBe(404);
    expect((await c3.page.request.get(`/api/task-runs/${c2Assessment}`)).status()).toBe(404);

    const records = await db.query(`SELECT r.id, r.stage, r.model_config, r.policy_version,
      (SELECT count(*)::int FROM srs_submissions s WHERE s.run_id = r.id) AS submissions,
      (SELECT count(*)::int FROM assistant_requests a WHERE a.run_id = r.id) AS requests,
      (SELECT count(*)::int FROM suggestion_decisions d WHERE d.run_id = r.id) AS decisions
      FROM task_runs r WHERE r.id = ANY($1::uuid[])`,
      [[c2.runId, c3.runId, c2Assessment, c3Assessment]]);
    expect(records.rows).toHaveLength(4);
    for (const run of [c2, c3]) {
      expect(records.rows.find((row) => row.id === run.runId)).toMatchObject({
        stage: "srs", model_config: "fake-ai-v1", submissions: 1,
        requests: run.condition === "C2" ? 1 : 2, decisions: 1,
      });
    }
    for (const runId of [c2Assessment, c3Assessment]) {
      expect(records.rows.find((row) => row.id === runId)).toMatchObject({
        stage: "assessment", model_config: "none", policy_version: "ai-free-v1",
        submissions: 1, requests: 0, decisions: 0,
      });
    }
  } finally {
    await Promise.all(pages.map((page) => page.context().close()));
    await db.end();
  }
});
