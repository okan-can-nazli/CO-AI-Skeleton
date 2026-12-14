import { expect, test } from "@playwright/test";
import { Client } from "pg";

test("MVP-1 prepares a synthetic session for preserved editor acceptance", async ({ request }) => {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl || new URL(databaseUrl).pathname !== "/coai_test") {
    throw new Error("The e2e test requires a dedicated coai_test database.");
  }

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query("DELETE FROM task_runs");
    await client.query("DELETE FROM participant_sessions");
    await client.query("DELETE FROM srs_documents");
  } finally {
    await client.end();
  }

  const response = await request.post("/api/session", {
    data: {
      token: "SYNTHETIC-C2-ALPHA",
      noticeAcknowledged: true,
      noticeVersion: "synthetic-notice-v1",
    },
  });
  expect(response.status()).toBe(201);
  await request.storageState({ path: "test-results/.auth/baseline.json" });
});
