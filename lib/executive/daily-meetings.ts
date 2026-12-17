import type { Prisma } from "@prisma/client";
import { formatClientPlanLabel } from "@/lib/client-plan/format";
import { buildDailyMeetingsPdf, type DailyMeeting } from "./daily-meetings-pdf";
import { prisma } from "@/lib/prisma";
import { scheduledMeetingStatus } from "@/lib/api/calendar-store";
import { CALENDLY_TEAM_LABELS, type CalendlyTeamId } from "@/lib/calendly/labels";
import { meetingDayStart, moveMeetingDay } from "@/lib/zoom/schedule";
import { schedulerFromHistory } from "@/lib/zoom/scheduler";
import { STATUS_LABELS } from "./calendar-filters";

const planSelect = { uniqueCode: true, planName: true, isapreRef: { select: { name: true } } } as const;

/** Admin export. A client's next call may already point to a different booking. */
export async function dailyMeetingsPdf(day: string) {
  const range = { gte: meetingDayStart(day), lt: meetingDayStart(moveMeetingDay(day, 1)) };
  const zoom: Prisma.ZoomMeetingWhereInput = { startsAt: range, status: { in: ["SCHEDULED", "CANCELED", "COMPLETED", "NO_SHOW"] } };
  const clients = await prisma.user.findMany({
    where: {
      role: "CLIENT",
      OR: [
        { nextCallAt: range },
        { zoomMeetings: { some: zoom } },
        { calendlyBookings: { some: { startAt: range } } },
      ],
    },
    select: {
      fullName: true, pipelineNotes: true, assignedExecutive: { select: { fullName: true } },
      advisedPlan: { select: planSelect },
      quotes: { orderBy: { createdAt: "desc" }, take: 1, select: { plan: { select: planSelect } } },
      nextCallAt: true, confirmationCallAt: true, preferredContactMethod: true,
      calendlyTeam: true, zoomJoinUrl: true,
      zoomMeetings: {
        where: zoom,
        select: {
          startsAt: true, createdAt: true, team: true, scheduledByName: true, status: true,
          clientConfirmedAt: true, manualConfirmedAt: true, reminderSentAt: true,
        },
      },
      calendlyBookings: {
        where: { startAt: range },
        select: { startAt: true, calendlyTeam: true, status: true },
      },
    },
  });

  const rows: DailyMeeting[] = [];
  for (const client of clients) {
    const plan = client.advisedPlan ?? client.quotes[0]?.plan;
    const interest = plan ? formatClientPlanLabel({
      planCode: plan.uniqueCode, planName: plan.planName, isapre: plan.isapreRef.name,
    }) : "Sin plan registrado";
    const add = (start: Date, channel: "Zoom" | "WhatsApp", status: string,
      team?: CalendlyTeamId | null, author?: string | null) => {
      rows.push({
        start, channel, status, client: client.fullName, plan: interest,
        executive: client.assignedExecutive?.fullName || "Sin asignar",
        author: author || null, team: team ? CALENDLY_TEAM_LABELS[team] : null,
      });
    };
    const next = client.nextCallAt;
    const whatsapp = client.preferredContactMethod === "WHATSAPP";
    let projected = false;
    for (const booking of client.zoomMeetings) {
      const current = !whatsapp && next?.getTime() === +booking.startsAt;
      projected ||= current;
      const status = booking.status === "SCHEDULED"
        ? booking.clientConfirmedAt ? "Confirmada por el cliente" : booking.manualConfirmedAt ? "Confirmada manualmente"
          : STATUS_LABELS[scheduledMeetingStatus(true, current ? client.confirmationCallAt : null, booking)]
        : booking.status === "COMPLETED" || booking.status === "CANCELED" || booking.status === "NO_SHOW"
          ? STATUS_LABELS[booking.status] : null;
      if (status) add(booking.startsAt, "Zoom", status, booking.team,
        schedulerFromHistory(client.pipelineNotes, booking.startsAt, booking));
    }
    for (const booking of client.calendlyBookings) {
      const current = !whatsapp && next?.getTime() === +booking.startAt;
      projected ||= current;
      const status = booking.status === "SCHEDULED"
        ? scheduledMeetingStatus(true, current ? client.confirmationCallAt : null) : booking.status;
      add(booking.startAt, "Zoom", STATUS_LABELS[status], booking.calendlyTeam,
        schedulerFromHistory(client.pipelineNotes, booking.startAt));
    }
    // WhatsApp and older meetings without a booking live in the agenda itself.
    if (next && next >= range.gte && next < range.lt && !projected &&
        (whatsapp || client.preferredContactMethod === "ZOOM" || client.zoomJoinUrl || client.calendlyTeam)) {
      add(next, whatsapp ? "WhatsApp" : "Zoom", STATUS_LABELS.PENDING,
        whatsapp ? null : client.calendlyTeam, schedulerFromHistory(client.pipelineNotes, next));
    }
  }
  if (!rows.length) return null;

  rows.sort((a, b) => +a.start - +b.start);
  return buildDailyMeetingsPdf(day, rows);
}
