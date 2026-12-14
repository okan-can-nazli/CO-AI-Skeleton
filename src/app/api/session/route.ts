import { NextRequest, NextResponse } from "next/server";
import { currentSession, NOTICE_TEXT, NOTICE_VERSION, SESSION_COOKIE, startSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const current = await currentSession(request);
  return NextResponse.json({
    notice: { version: NOTICE_VERSION, text: NOTICE_TEXT },
    internalTestMode: process.env.INTERNAL_TEST_MODE === "true",
    session: current ? {
      participantId: current.session.participantId,
      condition: current.session.condition,
      taskRunId: current.run.id,
      noticeVersion: current.session.noticeVersion,
    } : null,
  });
}

export async function POST(request: NextRequest) {
  if (await currentSession(request)) {
    return NextResponse.json({ error: "A session is already active." }, { status: 409 });
  }
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  if (typeof body.token !== "string" || body.token.length > 200 ||
      typeof body.noticeAcknowledged !== "boolean" ||
      typeof body.noticeVersion !== "string" ||
      (body.condition !== undefined && typeof body.condition !== "string")) {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  try {
    const { session, run, secret } = await startSession(
      body.token, body.noticeAcknowledged, body.noticeVersion, body.condition as string | undefined,
    );
    const response = NextResponse.json({
      participantId: session.participantId, condition: session.condition,
      taskRunId: run.id, noticeVersion: session.noticeVersion,
    }, { status: 201 });
    response.cookies.set(SESSION_COOKIE, secret, {
      httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production",
      path: "/", maxAge: 60 * 60 * 12,
    });
    return response;
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (["NOTICE_REQUIRED", "INVALID_CONDITION", "CONDITION_NOT_ALLOWED", "INVALID_TOKEN", "TOKEN_USED"].includes(code)) {
      return NextResponse.json({ error: code }, { status: code === "TOKEN_USED" ? 409 : 400 });
    }
    console.error("Unable to start synthetic session", error);
    return NextResponse.json({ error: "Session could not be started." }, { status: 503 });
  }
}
