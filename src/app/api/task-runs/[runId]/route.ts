import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { srsSubmissions, taskRuns } from "@/db/schema";
import { currentSession } from "@/lib/session";
import { getWorkspace } from "@/lib/workspace";

type Context = { params: Promise<{ runId: string }> };
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, context: Context) {
  const current = await currentSession(request);
  if (!current) return NextResponse.json({ error: "Session required." }, { status: 401 });
  if ((await context.params).runId !== current.run.id) {
    return NextResponse.json({ error: "Task run not found." }, { status: 404 });
  }
  const condition = request.nextUrl.searchParams.get("condition");
  if (condition && condition !== current.session.condition) {
    return NextResponse.json({ error: "Condition is pinned to this session." }, { status: 403 });
  }
  const workspace = await getWorkspace(current.run.id);
  return NextResponse.json({
    ...workspace, condition: current.session.condition,
    participantId: current.session.participantId,
  });
}

export async function PATCH(request: NextRequest, context: Context) {
  const current = await currentSession(request);
  if (!current) return NextResponse.json({ error: "Session required." }, { status: 401 });
  if ((await context.params).runId !== current.run.id) {
    return NextResponse.json({ error: "Task run not found." }, { status: 404 });
  }
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  if (typeof body.plan !== "string" || body.plan.length > 5000 ||
      (body.condition !== undefined && body.condition !== current.session.condition)) {
    return NextResponse.json({ error: "Invalid plan or condition." }, { status: 400 });
  }
  const plan = body.plan;
  const locked = await db.transaction(async (tx) => {
    await tx.select({ id: taskRuns.id }).from(taskRuns)
      .where(eq(taskRuns.id, current.run.id)).for("update").limit(1);
    if ((await tx.select({ id: srsSubmissions.id }).from(srsSubmissions)
      .where(eq(srsSubmissions.runId, current.run.id)).limit(1))[0]) return true;
    await tx.update(taskRuns).set({ plan }).where(eq(taskRuns.id, current.run.id));
    return false;
  });
  if (locked) return NextResponse.json({ error: "This SRS has been submitted and is locked." }, { status: 409 });
  return NextResponse.json({ plan });
}
