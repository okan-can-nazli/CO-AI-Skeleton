import { NextRequest, NextResponse } from "next/server";
import { currentSession } from "@/lib/session";
import { submitSrs } from "@/lib/submission";

export async function POST(request: NextRequest) {
  const current = await currentSession(request);
  if (!current) return NextResponse.json({ error: "Session required." }, { status: 401 });
  let body: unknown;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  if (!body || typeof body !== "object" ||
      (body as Record<string, unknown>).confirmed !== true ||
      (body as Record<string, unknown>).runId !== current.run.id) {
    return NextResponse.json({ error: "Explicit confirmation for this task run is required." }, { status: 400 });
  }
  try {
    return NextResponse.json(await submitSrs(current.run.id, current.session.id));
  } catch (error) {
    if (error instanceof Error && error.message === "DOCUMENT_NOT_SAVED") {
      return NextResponse.json({ error: "Save the SRS before submitting." }, { status: 409 });
    }
    console.error("Unable to submit SRS", error);
    return NextResponse.json({ error: "Submission could not be completed. Please retry." }, { status: 503 });
  }
}
