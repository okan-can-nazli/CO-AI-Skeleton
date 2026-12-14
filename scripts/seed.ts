import { sql } from "drizzle-orm";
import { createHash } from "node:crypto";

import { db, pool } from "../src/db";
import { studyTokens, tasks } from "../src/db/schema";
import { ASSESSMENT_SCENARIO, ASSESSMENT_TASK_ID } from "../src/lib/assessment-config";

const SYNTHETIC_TASK_ID = "8e0a2db8-e967-4dc5-b5bd-9fd87403408e";
const SYNTHETIC_C3_TASK_ID = "6aa71e6b-cc32-4450-a001-1e7d544583c3";
export const SYNTHETIC_TOKENS = [
  { token: "SYNTHETIC-C2-ALPHA", condition: "C2", taskId: SYNTHETIC_TASK_ID },
  { token: "SYNTHETIC-C3-BETA", condition: "C3", taskId: SYNTHETIC_C3_TASK_ID },
  { token: "SYNTHETIC-C2-GAMMA", condition: "C2", taskId: SYNTHETIC_TASK_ID },
] as const;

async function main() {
  try {
    await db
      .insert(tasks)
      .values({
        id: SYNTHETIC_TASK_ID,
        title: "Campus Room Booking System",
        scenario:
          "Specify a shared booking system where students can find and request university rooms, while facilities staff manage availability and approve requests.",
      })
      .onConflictDoUpdate({
        target: tasks.id,
        set: {
          title: sql`excluded.title`,
          scenario: sql`excluded.scenario`,
        },
      });

    await db.insert(tasks).values({
      id: SYNTHETIC_C3_TASK_ID,
      title: "Library Equipment Lending System",
      scenario: "Specify a lending system where students request library equipment and staff track availability and returns.",
    }).onConflictDoUpdate({
      target: tasks.id,
      set: { title: sql`excluded.title`, scenario: sql`excluded.scenario` },
    });

    await db.insert(tasks).values({
      id: ASSESSMENT_TASK_ID,
      title: "Campus Event Registration System",
      scenario: ASSESSMENT_SCENARIO,
    }).onConflictDoUpdate({
      target: tasks.id,
      set: { title: sql`excluded.title`, scenario: sql`excluded.scenario` },
    });

    for (const assignment of SYNTHETIC_TOKENS) {
      await db.insert(studyTokens).values({
        tokenHash: createHash("sha256").update(assignment.token).digest("hex"),
        condition: assignment.condition,
        taskId: assignment.taskId,
      }).onConflictDoNothing();
    }

    console.log("Synthetic tasks and C2/C3 test tokens are ready.");
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
