import { NextResponse } from "next/server";
import { updateClientPipeline } from "@/lib/api/client-pipeline-store";
import { parseClientProfilePayload } from "@/lib/api/parse-client-profile";
import { ApiError, apiErrorResponse, parseJsonBody } from "@/lib/api/api-error";
import { requireExecutiveOrAdminSession, assertSessionStaffSection } from "@/lib/auth/require-auth";
import { AUTH_REALM } from "@/lib/auth/constants";
import { normalizeClientPipelineStatus } from "@/lib/client-pipeline/constants";
import type { UpdateClientPipelineInput } from "@/types/client-pipeline";
import { isClientOrigin } from "@/types/user";

interface RouteContext {
  params: Promise<{ id: string }>;
}

function parsePipelinePayload(payload: unknown): UpdateClientPipelineInput {
  if (!payload || typeof payload !== "object") {
    throw new Error("Datos inválidos.");
  }

  const data = payload as Record<string, unknown>;
  const input: UpdateClientPipelineInput = {};
  for (const key of ["pauseUntilMonth", "pauseReason"] as const) {
    if (data[key] !== undefined) {
      if (typeof data[key] !== "string") throw new Error("Datos de pausa inválidos.");
      input[key] = data[key];
    }
  }

  if (data.pipelineStatus !== undefined) {
    if (typeof data.pipelineStatus !== "string") {
      throw new Error("Estado inválido.");
    }
    const normalizedStatus = normalizeClientPipelineStatus(data.pipelineStatus);
    if (!normalizedStatus) {
      throw new Error("Estado inválido.");
    }
    input.pipelineStatus = normalizedStatus;
  }

  if (data.manualStatusChange !== undefined) {
    if (typeof data.manualStatusChange !== "boolean") {
      throw new Error("manualStatusChange inválido.");
    }
    input.manualStatusChange = data.manualStatusChange;
  }

  if (data.statusChangeNote !== undefined) {
    if (typeof data.statusChangeNote !== "string") {
      throw new Error("Motivo de cambio de estatus inválido.");
    }
    input.statusChangeNote = data.statusChangeNote;
  }

  if (data.checklist !== undefined) {
    input.checklist = data.checklist as UpdateClientPipelineInput["checklist"];
  }

  if (data.closedRecord !== undefined) {
    input.closedRecord =
      data.closedRecord === null
        ? null
        : (data.closedRecord as UpdateClientPipelineInput["closedRecord"]);
  }

  if (data.pipelineNotes !== undefined) {
    input.pipelineNotes =
      typeof data.pipelineNotes === "string" ? data.pipelineNotes : null;
  }

  if (data.nextCallAt !== undefined) {
    if (data.nextCallAt === null) {
      input.nextCallAt = null;
    } else if (typeof data.nextCallAt === "string") {
      input.nextCallAt = data.nextCallAt;
    } else {
      throw new Error("Fecha de próximo llamado inválida.");
    }
  }

  if (data.completeZoomMeeting !== undefined) {
    if (data.completeZoomMeeting !== true || input.nextCallAt !== null) {
      throw new ApiError("Para completar la reunión se debe cerrar la gestión agendada.", 400, "INVALID_INPUT");
    }
    input.completeZoomMeeting = true;
    if (typeof data.expectedMeetingStart === "string") input.expectedMeetingStart = data.expectedMeetingStart;
  }

  if (data.reminderAt !== undefined) {
    if (data.reminderAt !== null &&
        (typeof data.reminderAt !== "string" || !Number.isFinite(Date.parse(data.reminderAt)))) {
      throw new ApiError("La fecha del recordatorio no es válida.", 400, "INVALID_REMINDER_AT");
    }
    input.reminderAt = data.reminderAt;
  }

  if (data.reminderNote !== undefined) {
    if (data.reminderNote !== null && typeof data.reminderNote !== "string") {
      throw new ApiError("La nota del recordatorio no es válida.", 400, "INVALID_REMINDER_NOTE");
    }
    input.reminderNote = data.reminderNote;
  }

  if (data.lastCallOutcome !== undefined) {
    input.lastCallOutcome =
      data.lastCallOutcome === null
        ? null
        : typeof data.lastCallOutcome === "string"
          ? data.lastCallOutcome
          : null;
  }

  if (data.preferredContactMethod !== undefined) {
    if (data.preferredContactMethod === null) {
      input.preferredContactMethod = null;
    } else if (
      typeof data.preferredContactMethod === "string" &&
      (data.preferredContactMethod === "ZOOM" ||
        data.preferredContactMethod === "WHATSAPP")
    ) {
      input.preferredContactMethod = data.preferredContactMethod;
    } else {
      throw new Error("Método de contacto inválido.");
    }
  }

  if (data.clientProfile !== undefined) {
    input.clientProfile = parseClientProfilePayload(data.clientProfile);
  }

  if (data.clientOrigin !== undefined) {
    if (typeof data.clientOrigin !== "string" || !isClientOrigin(data.clientOrigin)) {
      throw new Error("Origen de cliente inválido.");
    }
    input.clientOrigin = data.clientOrigin;
  }

  return input;
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const { realm, user } = await requireExecutiveOrAdminSession(request);
    assertSessionStaffSection(realm, user, "clientes");
    const { id } = await context.params;
    const payload = await parseJsonBody(request);
    const input = parsePipelinePayload(payload);

    const updated = await updateClientPipeline(id, input, {
      executiveAccountId: user.id,
      isAdmin: realm === AUTH_REALM.admin,
      executiveKind:
        realm === AUTH_REALM.executive
          ? (user as import("@/lib/auth/types").ExecutiveSessionUser).executiveKind
          : null,
    });

    if (
      realm === AUTH_REALM.executive &&
      (user as import("@/lib/auth/types").ExecutiveSessionUser).executiveKind ===
        "ISAPRES"
    ) {
      return NextResponse.json({ ...updated, pipelineNotes: null });
    }

    return NextResponse.json(updated);
  } catch (error) {
    console.error("PATCH /api/executive/clients/[id]/pipeline", error);
    const { body, status } = apiErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
