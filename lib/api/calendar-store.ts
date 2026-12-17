import type { CalendlyBookingStatus, ZoomMeetingStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { CalendarCallEvent } from "@/types/calendar";
import { CLIENT_CONTACT_METHOD_LABELS } from "@/types/client-pipeline";
import type { ClientContactMethod } from "@/types/client-pipeline";
import type { ClientPipelineStatus } from "@/types/client-pipeline";
import type { ExecutiveKind } from "@/types/staff-account";
import { schedulerFromHistory } from "@/lib/zoom/scheduler";
import { isDirectZoomEnabled } from "@/lib/zoom/config";

type CalendarClientRow = {
  id: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  rut: string | null;
  pipelineStatus: string;
  pipelineNotes: string | null;
  nextCallAt: Date | null;
  confirmationCallAt: Date | null;
  reminderAt: Date | null;
  reminderNote: string | null;
  preferredContactMethod: string | null;
  calendlyTeam: string | null;
  zoomJoinUrl: string | null;
  calendlyBookings?: { id: string; calendlyTeam: CalendarCallEvent["calendlyTeam"]; startAt: Date; status: CalendlyBookingStatus }[];
  zoomMeetings?: { id: string; createdAt: Date; reminderSentAt: Date | null; clientConfirmedAt: Date | null; manualConfirmedAt: Date | null; endsAt: Date; scheduledById: string | null; scheduledByName: string | null; status: ZoomMeetingStatus; team: NonNullable<CalendarCallEvent["zoomTeam"]>; joinUrl: string | null; startsAt: Date }[];
  assignedExecutiveId: string | null;
  trackingExecutiveId: string | null;
  assignedExecutive: {
    id: string;
    fullName: string;
    executiveKind: string | null;
  } | null;
  trackingExecutive: {
    id: string;
    fullName: string;
  } | null;
};

export function scheduledMeetingStatus(
  booked: boolean,
  confirmationCallAt: Date | null,
  zoom?: { clientConfirmedAt: Date | null; manualConfirmedAt: Date | null; reminderSentAt: Date | null },
): NonNullable<CalendarCallEvent["meetingStatus"]> {
  if (zoom?.clientConfirmedAt || zoom?.manualConfirmedAt) return "CONFIRMED";
  if (zoom?.reminderSentAt) return "REMINDER_SENT";
  return booked && !confirmationCallAt ? "CONFIRMED" : "PENDING";
}

function mapCallEvent(
  client: CalendarClientRow,
  startsAt: Date,
  kind: "call" | "confirmation" | "reminder",
): CalendarCallEvent {
  const contactMethod =
    (client.preferredContactMethod as ClientContactMethod | null) ?? null;
  const channelLabel = contactMethod
    ? CLIENT_CONTACT_METHOD_LABELS[contactMethod]
    : "Llamado";
  const activeZoom = client.zoomMeetings?.find((meeting) =>
    meeting.status === "SCHEDULED" && meeting.joinUrl === client.zoomJoinUrl &&
    meeting.startsAt.getTime() === client.nextCallAt?.getTime(),
  );
  const booked = activeZoom || client.calendlyBookings?.some((booking) =>
    booking.status === "SCHEDULED" && booking.startAt.getTime() === client.nextCallAt?.getTime() &&
    booking.calendlyTeam === client.calendlyTeam,
  );
  // A booked slot or a completed phone task is not a response to the email.
  const meetingStatus = kind === "call"
    ? scheduledMeetingStatus(Boolean(booked) && contactMethod !== "WHATSAPP", client.confirmationCallAt, activeZoom)
    : undefined;
  const reminderLabel = client.reminderNote?.trim() || "Recordatorio";
  const title =
    kind === "confirmation"
      ? `Confirmación Zoom — ${client.fullName}`
      : kind === "reminder"
        ? `Recordatorio · ${reminderLabel} — ${client.fullName}`
        : `${channelLabel} — ${client.fullName}`;

  return {
    id:
      kind === "confirmation"
        ? `${client.id}:confirmation`
        : kind === "reminder"
          ? `${client.id}:reminder`
          : client.id,
    clientId: client.id,
    clientName: client.fullName,
    startsAt: startsAt.toISOString(),
    title,
    kind,
    contactMethod: kind === "reminder" ? null : contactMethod,
    reminderNote: kind === "reminder" ? client.reminderNote : null,
    calendlyTeam:
      (client.calendlyTeam as CalendarCallEvent["calendlyTeam"]) ?? null,
    scheduledById: kind === "call" ? activeZoom?.scheduledById : undefined,
    scheduledByName: kind === "call" ? schedulerFromHistory(client.pipelineNotes, startsAt, activeZoom) : undefined,
    zoomBookingId: kind === "call" ? activeZoom?.id : undefined,
    manualConfirmedAt: kind === "call" ? activeZoom?.manualConfirmedAt?.toISOString() : undefined,
    zoomEndsAt: kind === "call" ? activeZoom?.endsAt.toISOString() : undefined,
    clientConfirmedAt: kind === "call" ? activeZoom?.clientConfirmedAt?.toISOString() : undefined,
    zoomTeam: kind === "reminder" ? null : activeZoom?.team ?? null,
    meetingStatus,
    zoomJoinUrl: kind === "reminder" ? null : client.zoomJoinUrl ?? null,
    clientEmail: client.email ?? null,
    clientPhone: client.phone ?? null,
    clientRut: client.rut ?? null,
    pipelineStatus: (client.pipelineStatus as ClientPipelineStatus) ?? null,
    assignedExecutiveId: client.assignedExecutive?.id ?? null,
    assignedExecutiveName: client.assignedExecutive?.fullName ?? null,
    assignedExecutiveKind:
      (client.assignedExecutive?.executiveKind as ExecutiveKind | null) ?? null,
    trackingExecutiveId: client.trackingExecutive?.id ?? null,
    trackingExecutiveName: client.trackingExecutive?.fullName ?? null,
  };
}

/**
 * Llamados / reuniones (`nextCallAt`), confirmaciones Zoom
 * (`confirmationCallAt`) y recordatorios (`reminderAt`).
 * - Admin: todos en el rango.
 * - Ejecutivo: asignados o en seguimiento (tracking).
 */
export async function readCalendarCallEvents(input: {
  from: Date;
  to: Date;
  executiveAccountId: string | null;
  includeHistory?: boolean;
}): Promise<CalendarCallEvent[]> {
  const direct = isDirectZoomEnabled();
  const range = { gte: input.from, lt: input.to };
  const history = input.includeHistory;
  const closedZoom = { startsAt: range, status: { in: ["CANCELED", "COMPLETED", "NO_SHOW"] as ZoomMeetingStatus[] } };
  const canceledBooking = { startAt: range, status: "CANCELED" as const };
  const clients = await prisma.user.findMany({
    where: {
      role: "CLIENT",
      pipelineStatus: { not: "PAUSADO" },
      AND: [
        ...(input.executiveAccountId
          ? [
              {
                OR: [
                  { assignedExecutiveId: input.executiveAccountId },
                  { trackingExecutiveId: input.executiveAccountId },
                ],
              },
            ]
          : []),
        {
          OR: [
            { nextCallAt: range },
            { confirmationCallAt: range },
            { reminderAt: range },
            ...(history && direct ? [{ zoomMeetings: { some: closedZoom } }] : []),
            ...(history ? [{ calendlyBookings: { some: canceledBooking } }] : []),
          ],
        },
      ],
    },
    select: {
      id: true,
      fullName: true,
      email: true,
      phone: true,
      rut: true,
      pipelineStatus: true,
      pipelineNotes: true,
      nextCallAt: true,
      confirmationCallAt: true,
      reminderAt: true,
      reminderNote: true,
      preferredContactMethod: true,
      calendlyTeam: true,
      zoomJoinUrl: true,
      calendlyBookings: {
        where: { startAt: range, status: history ? { in: ["SCHEDULED", "CANCELED"] } : "SCHEDULED" },
        select: { id: true, startAt: true, status: true, calendlyTeam: true },
      },
      ...(direct ? { zoomMeetings: {
        where: { OR: [{ status: "SCHEDULED" as const }, ...(history ? [closedZoom] : [])] },
        select: { id: true, createdAt: true, reminderSentAt: true, clientConfirmedAt: true, manualConfirmedAt: true, endsAt: true, scheduledById: true, scheduledByName: true, status: true, team: true, joinUrl: true, startsAt: true },
      } } : {}),
      assignedExecutiveId: true,
      trackingExecutiveId: true,
      assignedExecutive: {
        select: {
          id: true,
          fullName: true,
          executiveKind: true,
        },
      },
      trackingExecutive: {
        select: {
          id: true,
          fullName: true,
        },
      },
    },
    orderBy: { nextCallAt: "asc" },
  });

  const events: CalendarCallEvent[] = [];

  for (const client of clients) {
    const row = client as CalendarClientRow;

    const assigned = !input.executiveAccountId || row.assignedExecutiveId === input.executiveAccountId;
    if (assigned && row.nextCallAt && row.nextCallAt >= input.from && row.nextCallAt < input.to) {
      events.push(mapCallEvent(row, row.nextCallAt, "call"));
    }

    // Closed bookings have their own slot and team. Never expose a newer meeting's link.
    if (history && assigned) {
      const addClosed = (id: string, start: Date, status: "CANCELED" | "COMPLETED" | "NO_SHOW",
        team: CalendarCallEvent["zoomTeam"], source: "zoom" | "calendly", scheduledByName: string | null = null,
        scheduledById: string | null = null) => {
        events.push({
          ...mapCallEvent(row, start, "call"),
          id: `${source}:${id}`, meetingStatus: status, title: `Zoom — ${row.fullName}`,
          contactMethod: "ZOOM", zoomJoinUrl: null, zoomBookingId: null, zoomEndsAt: undefined, manualConfirmedAt: null, clientConfirmedAt: null, scheduledById, scheduledByName,
          zoomTeam: source === "zoom" ? team : null,
          calendlyTeam: source === "calendly" ? team : null,
        });
      };
      for (const meeting of row.zoomMeetings ?? []) {
        if (meeting.status === "CANCELED" || meeting.status === "COMPLETED" || meeting.status === "NO_SHOW") {
          addClosed(meeting.id, meeting.startsAt, meeting.status, meeting.team, "zoom",
            schedulerFromHistory(row.pipelineNotes, meeting.startsAt, meeting), meeting.scheduledById);
        }
      }
      for (const booking of row.calendlyBookings ?? []) {
        if (booking.status === "CANCELED") addClosed(booking.id, booking.startAt, booking.status, booking.calendlyTeam, "calendly");
      }
    }

    if (
      row.confirmationCallAt &&
      row.confirmationCallAt >= input.from &&
      row.confirmationCallAt < input.to
    ) {
      const isTracker =
        !input.executiveAccountId ||
        row.trackingExecutiveId === input.executiveAccountId;
      const isAssignee =
        !input.executiveAccountId ||
        row.assignedExecutiveId === input.executiveAccountId;
      if (isTracker || isAssignee) {
        events.push(mapCallEvent(row, row.confirmationCallAt, "confirmation"));
      }
    }

    if (
      row.reminderAt &&
      row.reminderAt >= input.from &&
      row.reminderAt < input.to
    ) {
      const isAssignee =
        !input.executiveAccountId ||
        row.assignedExecutiveId === input.executiveAccountId;
      const isTracker =
        !input.executiveAccountId ||
        row.trackingExecutiveId === input.executiveAccountId;
      if (isAssignee || isTracker) {
        events.push(mapCallEvent(row, row.reminderAt, "reminder"));
      }
    }
  }

  return events.sort(
    (a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime(),
  );
}
