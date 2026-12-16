import { expect, request as playwrightRequest, test } from "@playwright/test";
import { Client } from "pg";

test.beforeEach(async () => {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl || new URL(databaseUrl).pathname !== "/coai_test") {
    throw new Error("MVP-1 requires the dedicated coai_test database.");
  }
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  await client.query("DELETE FROM task_runs");
  await client.query("DELETE FROM participant_sessions");
  await client.query("DELETE FROM srs_documents");
  await client.end();
});

test("MVP-1 isolates two token-assigned task runs and rejects condition tampering", async ({ page, request, baseURL }) => {
  expect((await request.get("/api/workspace")).status()).toBe(401);
  const wrongNotice = await request.post("/api/session", {
    data: { token: "SYNTHETIC-C2-ALPHA", noticeAcknowledged: true, noticeVersion: "stale-notice" },
  });
  expect(wrongNotice.status()).toBe(400);
  const noNotice = await request.post("/api/session", {
    data: { token: "SYNTHETIC-C2-ALPHA", noticeAcknowledged: false, noticeVersion: "synthetic-notice-v1" },
  });
  expect(noNotice.status()).toBe(400);
  const forgedCondition = await request.post("/api/session", {
    data: { token: "SYNTHETIC-C2-ALPHA", noticeAcknowledged: true, noticeVersion: "synthetic-notice-v1", condition: "C3" },
  });
  expect(forgedCondition.status()).toBe(400);

  const c2Start = await request.post("/api/session", {
    data: { token: "SYNTHETIC-C2-ALPHA", noticeAcknowledged: true, noticeVersion: "synthetic-notice-v1" },
  });
  expect(c2Start.status()).toBe(201);
  const c2 = await c2Start.json();
  expect(c2).not.toHaveProperty("condition");
  expect((await request.post("/api/session", {
    data: { token: "SYNTHETIC-C2-ALPHA", noticeAcknowledged: true, noticeVersion: "synthetic-notice-v1" },
  })).status()).toBe(409);

  const c3Request = await playwrightRequest.newContext({ baseURL });
  try {
    const c3Start = await c3Request.post("/api/session", {
      data: { token: "SYNTHETIC-C3-BETA", noticeAcknowledged: true, noticeVersion: "synthetic-notice-v1" },
    });
    expect(c3Start.status()).toBe(201);
    const c3 = await c3Start.json();
    expect(c3).not.toHaveProperty("condition");
    expect(c3.participantId).not.toBe(c2.participantId);

    const c2Run = await (await request.get(`/api/task-runs/${c2.taskRunId}`)).json();
    const c3Run = await (await c3Request.get(`/api/task-runs/${c3.taskRunId}`)).json();
    expect(c2Run.task.id).not.toBe(c3Run.task.id);
    expect(c2Run.task.title).not.toBe(c3Run.task.title);
    expect(c2Run).not.toHaveProperty("condition");
    expect(c3Run).not.toHaveProperty("condition");
    expect(c2Run.taskRun).not.toHaveProperty("policyVersion");
    expect(c3Run.taskRun).not.toHaveProperty("policyVersion");
    const sessionInfo = await (await request.get("/api/session")).json();
    expect(sessionInfo.session.participantId).toBe(c2.participantId);
    expect(sessionInfo.session).not.toHaveProperty("condition");
    expect((await request.get(`/api/task-runs/${c3.taskRunId}`)).status()).toBe(404);
    expect((await c3Request.get(`/api/task-runs/${c2.taskRunId}`)).status()).toBe(404);
    expect((await request.patch(`/api/task-runs/${c3.taskRunId}`, {
      data: { plan: "tamper" },
    })).status()).toBe(404);
    // Any client-supplied condition is rejected identically, so it cannot be used to probe the assignment.
    for (const condition of ["C2", "C3"]) {
      expect((await request.get(`/api/task-runs/${c2.taskRunId}?condition=${condition}`)).status()).toBe(400);
      expect((await c3Request.get(`/api/workspace?condition=${condition}`)).status()).toBe(400);
    }
    expect((await request.put(`/api/tasks/${c3Run.task.id}/document`, {
      data: { condition: "C3" },
    })).status()).toBe(403);
    expect((await request.put(`/api/tasks/${c3Run.task.id}/document`, {
      data: { templateId: c3Run.template.templateId, templateVersion: c3Run.template.version,
        sections: [], requirements: [] },
    })).status()).toBe(404);

    const client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      const records = await client.query("SELECT participant_id, condition, notice_version, notice_accepted_at FROM participant_sessions ORDER BY condition");
      expect(records.rows).toHaveLength(2);
      expect(records.rows.map((row) => row.condition)).toEqual(["C2", "C3"]);
      expect(records.rows.every((row) => row.notice_version === "synthetic-notice-v1" && row.notice_accepted_at)).toBe(true);
      const policies = await client.query("SELECT s.condition, r.policy_version FROM task_runs r JOIN participant_sessions s ON s.id = r.session_id ORDER BY s.condition");
      expect(policies.rows).toEqual([
        { condition: "C2", policy_version: "synthetic-c2-v1" },
        { condition: "C3", policy_version: "synthetic-c3-v1" },
      ]);
    } finally { await client.end(); }

    await page.context().addCookies((await request.storageState()).cookies);
    await page.goto("/");
    await expect(page.getByText(c2Run.task.title).first()).toBeVisible();
    await expect(page.getByText(c3Run.task.title)).toHaveCount(0);
  } finally { await c3Request.dispose(); }
});

test("MVP-1 isolates documents for two sessions with the same assigned task", async ({ request, baseURL }) => {
  const other = await playwrightRequest.newContext({ baseURL });
  const replay = await playwrightRequest.newContext({ baseURL });
  try {
    for (const [context, token] of [[request, "SYNTHETIC-C2-ALPHA"], [other, "SYNTHETIC-C2-GAMMA"]] as const) {
      expect((await context.post("/api/session", { data: {
        token, noticeAcknowledged: true, noticeVersion: "synthetic-notice-v1",
      } })).status()).toBe(201);
    }
    expect((await replay.post("/api/session", { data: {
      token: "SYNTHETIC-C2-ALPHA", noticeAcknowledged: true,
      noticeVersion: "synthetic-notice-v1",
    } })).status()).toBe(409);

    const first = await (await request.get("/api/workspace")).json();
    const second = await (await other.get("/api/workspace")).json();
    expect(first.task.id).toBe(second.task.id);
    expect(first.taskRun.id).not.toBe(second.taskRun.id);
    const sections = first.template.sections.map((section: { sectionId: string }) => ({
      sectionId: section.sectionId, content: section.sectionId === "introduction" ? "First session only" : "",
      status: "in_progress",
    }));
    const save = await request.put(`/api/tasks/${first.task.id}/document`, { data: {
      templateId: first.template.templateId, templateVersion: first.template.version,
      sections, requirements: [],
    } });
    expect(save.status()).toBe(200);
    expect((await (await other.get("/api/workspace")).json()).document).toBeNull();
    expect((await (await request.get("/api/workspace")).json()).document.sections[0].content)
      .toBe("First session only");
    expect((await other.get(`/api/task-runs/${first.taskRun.id}`)).status()).toBe(404);

    const plan = await other.patch(`/api/task-runs/${second.taskRun.id}`, {
      data: { plan: "Optional second-session plan" },
    });
    expect(plan.status()).toBe(200);
    expect((await (await request.get("/api/workspace")).json()).taskRun.plan).toBe("");
    expect((await (await other.get("/api/workspace")).json()).taskRun.plan).toBe("Optional second-session plan");

    const client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      await client.query("UPDATE tasks SET scenario = $1 WHERE id = $2", ["Newer synthetic scenario", first.task.id]);
      const pinned = await (await request.get("/api/workspace")).json();
      expect(pinned.task.scenario).toBe(first.task.scenario);
      expect(pinned.taskRun.templateVersion).toBe(first.template.version);
      expect(pinned.taskRun.protocolVersion).toBe("synthetic-protocol-v1");
      expect(pinned.taskRun.modelConfig).toBe("fake-ai-v1");
      expect(pinned.taskRun.taskOrder).toBe(1);
    } finally {
      await client.query("UPDATE tasks SET scenario = $1 WHERE id = $2", [first.task.scenario, first.task.id]);
      await client.end();
    }
  } finally { await other.dispose(); await replay.dispose(); }
});
