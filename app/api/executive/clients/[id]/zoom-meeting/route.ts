import { NextResponse } from "next/server";
import { isCalendlyTeamId } from "@/lib/calendly/labels";
import { ApiError, apiErrorResponse, parseJsonBody } from "@/lib/api/api-error";
import { AUTH_REALM } from "@/lib/auth/constants";
import { assertSessionStaffSection, requireExecutiveOrAdminSession } from "@/lib/auth/require-auth";
import type { ExecutiveSessionUser } from "@/lib/auth/types";
import { prisma } from "@/lib/prisma";
import { isDirectZoomEnabled, listZoomTeams } from "@/lib/zoom/config";
import {
  busyZoomTeams,
  changeDirectZoomMeeting,
  findActiveZoomMeeting,
  legacyZoomPending,
  parseZoomStart,
  publicZoomMeeting,
  readZoomClient,
  recordZoomAttendance,
  scheduleDirectZoomMeeting,
  type ZoomActor,
} from "@/lib/zoom/meeting-store";

type RouteContext = { params: Promise<{ id: string }> };

async function getActor(request: Request): Promise<ZoomActor> {
  const { realm, user } = await requireExecutiveOrAdminSession(request);
  assertSessionStaffSection(realm, user, "clientes");
  return {
    executiveAccountId: user.id,
    isAdmin: realm === AUTH_REALM.admin,
    executiveKind: realm === AUTH_REALM.executive ? (user as ExecutiveSessionUser).executiveKind : null,
    name: user.fullName,
  };
}

function assertEnabled() {
  if (!isDirectZoomEnabled()) throw new ApiError("La integración directa con Zoom está desactivada.", 503, "ZOOM_DISABLED");
}

function handleError(error: unknown) {
  const { body, status } = apiErrorResponse(error);
  if (status === 500) console.error("CRM Zoom meeting", error instanceof Error ? error.name : "unknown");
  return NextResponse.json(body, { status });
}

async function payload(request: Request) {
  const data = await parseJsonBody(request);
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new ApiError("Datos de reunión inválidos.", 400, "INVALID_INPUT");
  return data as Record<string, unknown>;
}

function readNote(note: unknown) {
  if (note === undefined) return undefined;
  if (typeof note !== "string" || note.length > 1000) throw new ApiError("La nota puede tener hasta 1000 caracteres.", 400, "INVALID_INPUT");
  return note.trim();
}

function readMeetingId(value: unknown) {
  if (typeof value !== "string" || !value.trim()) throw new ApiError("Indica la reunión de la ficha.", 400, "INVALID_INPUT");
  return value;
}

export async function GET(request: Request, context: RouteContext) {
  try {
    const actor = await getActor(request);
    if (!isDirectZoomEnabled()) return NextResponse.json({ enabled: false, teams: [], meeting: null, legacyPending: false });
    const { id } = await context.params;
    const availabilityAt = new URL(request.url).searchParams.get("availabilityAt");
    const client = await readZoomClient(prisma, id, actor, availabilityAt !== null ? "write" : "read");
    const meeting = await findActiveZoomMeeting(prisma, client.id);
    if (availabilityAt !== null) {
      // Other executives' reservations affect availability, but their client data stays private.
      const busyTeams = await busyZoomTeams(prisma, parseZoomStart(availabilityAt), meeting?.id);
      return NextResponse.json({ busyTeams }, { headers: { "Cache-Control": "private, no-store" } });
    }
    return NextResponse.json({
      enabled: true,
      teams: listZoomTeams(),
      meeting: publicZoomMeeting(meeting),
      legacyPending: !meeting && await legacyZoomPending(prisma, client),
    });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(request: Request, context: RouteContext) {
  try {
    const actor = await getActor(request);
    assertEnabled();
    const { id } = await context.params;
    const data = await payload(request);
    if (!isCalendlyTeamId(data.team)) throw new ApiError("Selecciona un equipo Zoom.", 400, "ZOOM_INVALID_TEAM");
    return NextResponse.json(await scheduleDirectZoomMeeting({
      clientId: id, team: data.team, startsAt: parseZoomStart(data.startsAt), actor, note: readNote(data.note),
    }));
  } catch (error) {
    return handleError(error);
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const actor = await getActor(request);
    assertEnabled();
    const { id } = await context.params;
    const data = await payload(request);
    if (data.action === "attendance") {
      const { status, expectedStart } = data;
      if ((status !== "CONFIRMED" && status !== "COMPLETED" && status !== "NO_SHOW") ||
          typeof expectedStart !== "string") {
        throw new ApiError("Revisa el estado y el horario de la reunión.", 400, "INVALID_INPUT");
      }
      return NextResponse.json(await recordZoomAttendance({
        clientId: id, meetingId: readMeetingId(data.meetingId), actor, expectedStart, status,
      }));
    }
    if (data.action !== "refresh" && data.action !== "reschedule") {
      throw new ApiError("Acción de reunión inválida.", 400, "INVALID_INPUT");
    }
    const notifyClient = data.action === "reschedule" && data.notifyClient === true;
    if (notifyClient && (typeof data.expectedStart !== "string" || typeof data.expectedEmail !== "string")) {
      throw new ApiError("Confirma el horario y el correo de la ficha.", 400, "INVALID_INPUT");
    }
    const result = await changeDirectZoomMeeting({
      clientId: id, meetingId: readMeetingId(data.meetingId), actor,
      ...(data.action === "reschedule" ? {
        startsAt: parseZoomStart(data.startsAt), note: readNote(data.note), notifyClient,
        expectedStart: typeof data.expectedStart === "string" ? data.expectedStart : undefined,
        expectedEmail: typeof data.expectedEmail === "string" ? data.expectedEmail : undefined,
      } : {}),
    });
    return NextResponse.json(result);
  } catch (error) {
    return handleError(error);
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    const actor = await getActor(request);
    assertEnabled();
    const { id } = await context.params;
    const { meetingId, expectedStart, expectedEmail, notifyClient } = await payload(request);
    return NextResponse.json(await changeDirectZoomMeeting({
      clientId: id, meetingId: readMeetingId(meetingId), actor, cancel: true, notifyClient: notifyClient === true,
      expectedEmail: typeof expectedEmail === "string" ? expectedEmail : undefined,
      expectedStart: typeof expectedStart === "string" ? expectedStart : undefined,
    }));
  } catch (error) {
    return handleError(error);
  }
}
