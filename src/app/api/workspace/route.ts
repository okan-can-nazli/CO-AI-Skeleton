import { NextRequest, NextResponse } from "next/server";

import { getWorkspace } from "@/lib/workspace";
import { currentSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const current = await currentSession(request);
    if (!current) return NextResponse.json({ error: "Session required." }, { status: 401 });
    const requestedCondition = request.nextUrl.searchParams.get("condition");
    if (requestedCondition && requestedCondition !== current.session.condition) {
      return NextResponse.json({ error: "Condition is pinned to this session." }, { status: 403 });
    }
    const workspace = await getWorkspace(current.run.id);

    if (!workspace) {
      return NextResponse.json(
        { error: "No task is available. Run the database seed and try again." },
        { status: 404 },
      );
    }

    return NextResponse.json({
      ...workspace,
      condition: current.session.condition,
      document: workspace.document
        ? {
            ...workspace.document,
            updatedAt: workspace.document.updatedAt.toISOString(),
          }
        : null,
    });
  } catch (error) {
    console.error("Unable to load workspace", error);
    return NextResponse.json(
      { error: "The workspace could not be loaded. Check the database connection and retry." },
      { status: 503 },
    );
  }
}
