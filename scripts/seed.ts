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
  { token: "SYNTHETIC-C2-DELTA", condition: "C2", taskId: SYNTHETIC_TASK_ID },
  { token: "SYNTHETIC-C3-EPSILON", condition: "C3", taskId: SYNTHETIC_C3_TASK_ID },
] as const;

async function main() {
  try {
    await db
      .insert(tasks)
      .values({
        id: SYNTHETIC_TASK_ID,
        title: "Campus Room Booking System",
        scenario: [
          "Synthetic exercise: Specify a university room booking system for study rooms and small group meetings.",
          "Students need to search rooms by date, start/end time, capacity, and accessibility; inspect room details; request a time slot; and see whether a request is pending, approved, or rejected.",
          "Facilities staff maintain room availability and approve or reject requests. The system must prevent two approved bookings for the same room and overlapping time slots.",
          "For your SRS, identify the actors, the request/approval flow, the data each step needs, exception cases (such as no available room or a conflicting request), external interfaces, and measurable quality requirements.",
          "Exercise boundary: payments, room maintenance, and calendar synchronization are outside scope. Authentication method, approval deadline, and notification channel are not specified; record any proposal for these as an assumption rather than an established stakeholder decision.",
        ].join("\n\n"),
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
      scenario: [
        "Synthetic exercise: Specify a university library equipment lending system for items such as cameras and audio recorders.",
        "Students need to search items by category and requested dates, inspect availability, submit a borrowing request, and see whether it is pending, approved, rejected, checked out, or returned.",
        "Library staff maintain item availability, approve or reject requests, record checkout and return, and prevent the same physical item from being allocated to overlapping approved requests.",
        "For your SRS, identify the actors, request/approval/return flow, data needed at each step, exception cases (such as no item available or an overdue return), external interfaces, and measurable quality requirements.",
        "Exercise boundary: payments, fines, repairs, and delivery are outside scope. Identity provider, maximum loan period, and reminder channel are not specified; label any proposal for these as an assumption.",
      ].join("\n\n"),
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
