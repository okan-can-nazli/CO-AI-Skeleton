import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import { saveDocument } from "@/lib/workspace";
import { currentSession } from "@/lib/session";
import {
  documentPayloadSchema,
  MAX_REQUEST_BYTES,
  taskIdSchema,
} from "@/lib/validation";

type RouteContext = {
  params: Promise<{ taskId: string }>;
};

export async function PUT(request: NextRequest, context: RouteContext) {
  const current = await currentSession(request);
  if (!current) return NextResponse.json({ error: "Session required." }, { status: 401 });
  const declaredLength = Number(request.headers.get("content-length") ?? "0");

  if (Number.isFinite(declaredLength) && declaredLength > MAX_REQUEST_BYTES) {
    return NextResponse.json({ error: "The request is too large." }, { status: 413 });
  }

  try {
    const { taskId: rawTaskId } = await context.params;
    const taskId = taskIdSchema.parse(rawTaskId);
    const rawBody = await request.text();

    if (Buffer.byteLength(rawBody, "utf8") > MAX_REQUEST_BYTES) {
      return NextResponse.json({ error: "The request is too large." }, { status: 413 });
    }

    const input = JSON.parse(rawBody);
    if ((input.condition !== undefined && input.condition !== current.session.condition) ||
        (input.taskRunId !== undefined && input.taskRunId !== current.run.id)) {
      return NextResponse.json({ error: "Session assignment cannot be changed." }, { status: 403 });
    }
    if (taskId !== current.run.taskId) {
      return NextResponse.json({ error: "Task run not found." }, { status: 404 });
    }
    const payload = documentPayloadSchema.parse(input);
    const workspace = await saveDocument(taskId, current.run.id, current.session.id, payload);

    return NextResponse.json({
      document: workspace?.document
        ? {
            ...workspace.document,
            updatedAt: workspace.document.updatedAt.toISOString(),
          }
        : null,
      progress: workspace?.progress,
      acknowledgedRevision: workspace?.acknowledgedRevision,
      acknowledgedHash: workspace?.acknowledgedHash,
    });
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "The request body must be valid JSON." }, { status: 400 });
    }

    if (error instanceof ZodError) {
      return NextResponse.json(
        { error: error.issues[0]?.message ?? "The request is invalid." },
        { status: 400 },
      );
    }

    if (error instanceof Error && error.message === "TASK_NOT_FOUND") {
      return NextResponse.json({ error: "The requested task was not found." }, { status: 404 });
    }

    if (error instanceof Error && error.message === "TEMPLATE_VERSION_MISMATCH") {
      return NextResponse.json(
        { error: "This document is tied to a different template version." },
        { status: 409 },
      );
    }
    if (error instanceof Error && error.message === "DOCUMENT_LOCKED") {
      return NextResponse.json({ error: "This SRS has been submitted and is locked." }, { status: 409 });
    }

    console.error("Unable to save SRS document", error);
    return NextResponse.json(
      { error: "The document could not be saved. Your unsaved changes are still in the editor." },
      { status: 503 },
    );
  }
}
