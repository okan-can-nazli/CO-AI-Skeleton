import { NextRequest, NextResponse } from "next/server";
import { startAssessment } from "@/lib/assessment";
import { currentSession } from "@/lib/session";

export async function POST(request: NextRequest) {
  const current = await currentSession(request);
  if (!current) return NextResponse.json({ error: "Session required." }, { status: 401 });
  try {
    const result = await startAssessment(current.session.id);
    return NextResponse.json({ taskRunId: result.runId }, { status: result.created ? 201 : 200 });
  } catch (error) {
    if (error instanceof Error && error.message === "PRIMARY_SUBMISSION_REQUIRED") {
      return NextResponse.json({ error: "Submit the first SRS before starting assessment." }, { status: 409 });
    }
    console.error("Unable to start assessment", error);
    return NextResponse.json({ error: "Assessment could not be started." }, { status: 503 });
  }
}
