import { createHmac, timingSafeEqual } from "node:crypto";
import type { ZoomMeeting } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { appendPipelineNoteLine } from "@/lib/client-pipeline/note-stamp";
import { deliverZoomEmail } from "@/lib/email/send-zoom-reschedule";
import { buildZoomReminder } from "@/lib/email/zoom-reminder";
import { resolveServerAppBaseUrl } from "@/lib/platform/routing";
import { apiForMeeting, lockZoom } from "./meeting-store";
import { meetingNotificationAddress } from "./notification-address";
import { isDirectZoomEnabled } from "./config";

const LEAD_MS = 20 * 60_000;

function signature(meeting: ZoomMeeting, email: string) {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("Falta configurar la firma de Zoom.");
  return createHmac("sha256", secret).update(JSON.stringify([
    "zoom-confirm-v1", meeting.id, meeting.clientId, meeting.reminderVersion,
    +meeting.startsAt, meeting.joinUrl, email,
  ])).digest("base64url");
}

function confirmationLink(meeting: ZoomMeeting, email: string) {
  const production = process.env.VERCEL_ENV === "production" || process.env.APP_ENV === "production";
  const base = production ? resolveServerAppBaseUrl() :
    process.env.ZOOM_REMINDER_BASE_URL || "http://127.0.0.1:3000";
  const url = new URL("/confirmar-zoom", base);
  if (url.protocol !== "https:" && (production || !["localhost", "127.0.0.1"].includes(url.hostname))) {
    throw new Error("Revisa el origen del enlace de Zoom.");
  }
  // The fragment stays out of HTTP access logs and link preview requests.
  url.hash = meeting.id + "." + signature(meeting, email);
  return url.href;
}

const clientFields = {
  fullName: true, email: true, nextCallAt: true, zoomJoinUrl: true, pipelineStatus: true,
} as const;

function isCurrent(meeting: ZoomMeeting & { client: {
  nextCallAt: Date | null; zoomJoinUrl: string | null; pipelineStatus: string | null;
} }, now: Date) {
  const { client } = meeting;
  return meeting.status === "SCHEDULED" && meeting.startsAt > now && +meeting.startsAt <= +now + LEAD_MS &&
    meeting.startsAt.getTime() === client.nextCallAt?.getTime() && meeting.joinUrl &&
    meeting.joinUrl === client.zoomJoinUrl && !["PERDIDO", "PAUSADO", "RECEPCIONADO"].includes(client.pipelineStatus ?? "");
}

async function remind(row: ZoomMeeting, clock: () => Date) {
  if (!row.meetingId) return "skipped";
  // Check Zoom before sending, including changes made outside the CRM.
  const remote = await apiForMeeting(row).read(row.meetingId);
  if (+remote.startsAt !== +row.startsAt || remote.joinUrl !== row.joinUrl) return "skipped";

  return prisma.$transaction(async (db) => {
    await lockZoom(db, `client:${row.clientId}`);
    const current = await db.zoomMeeting.findUnique({
      where: { id: row.id }, include: { client: { select: clientFields } },
    });
    if (!current || current.reminderVersion !== row.reminderVersion || current.reminderSentAt ||
        current.clientConfirmedAt || !isCurrent(current, clock())) return "skipped";
    const to = meetingNotificationAddress(current.client.email);
    if (!to) return "invalid";
    const executive = current.scheduledById ? await db.staffAccount.findFirst({
      where: { id: current.scheduledById, active: true, role: { not: "BOT" } },
      select: { fullName: true, phone: true },
    }) : null;
    const email = buildZoomReminder({
      clientName: current.client.fullName, startsAt: current.startsAt, joinUrl: remote.joinUrl,
      confirmUrl: confirmationLink(current, to), executive: executive?.fullName ?? null,
      phone: executive?.phone ?? null,
    });
    const status = await deliverZoomEmail({
      ...email, to, revision: `zoom-reminder-${current.id}-${current.reminderVersion}`,
    });
    if (status === "sent") {
      await db.zoomMeeting.update({ where: { id: current.id }, data: { reminderSentAt: clock() } });
    }
    return status;
  }, { timeout: 20_000 });
}

export async function sendDueZoomReminders(clock: () => Date = () => new Date()) {
  const stats = { sent: 0, failed: 0, skipped: 0, invalid: 0, simulated: 0 };
  if (!isDirectZoomEnabled()) return stats;
  const now = clock();
  const due = await prisma.zoomMeeting.findMany({
    where: { status: "SCHEDULED", reminderSentAt: null, clientConfirmedAt: null,
      startsAt: { gt: now, lte: new Date(+now + LEAD_MS) } },
    orderBy: { startsAt: "asc" },
  });
  for (const meeting of due) {
    try {
      const result = await remind(meeting, clock);
      stats[result]++;
    } catch {
      // Network errors and lock contention can be retried until the meeting starts.
      stats.failed++;
    }
  }
  return stats;
}

export async function confirmZoomAttendance(token: string): Promise<Date | null> {
  const match = /^([a-zA-Z0-9_-]{1,64})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match || !isDirectZoomEnabled()) return null;
  const [, id, supplied] = match;
  const row = await prisma.zoomMeeting.findUnique({ where: { id }, select: { clientId: true } });
  if (!row) return null;
  return prisma.$transaction(async (db) => {
    await lockZoom(db, `client:${row.clientId}`);
    const current = await db.zoomMeeting.findUnique({
      where: { id }, include: { client: { select: { ...clientFields, updatedAt: true, pipelineNotes: true } } },
    });
    if (!current?.reminderSentAt || !isCurrent(current, new Date())) return null;
    const to = meetingNotificationAddress(current.client.email);
    if (!to || !timingSafeEqual(Buffer.from(supplied), Buffer.from(signature(current, to)))) return null;
    if (current.clientConfirmedAt) return current.startsAt;
    await db.zoomMeeting.update({ where: { id }, data: { clientConfirmedAt: new Date() } });
    await db.user.update({
      where: { id: current.clientId, updatedAt: current.client.updatedAt },
      data: {
        confirmationCallAt: null,
        pipelineNotes: appendPipelineNoteLine(current.client.pipelineNotes,
          "Asistencia a la reunión Zoom confirmada por correo.", "Cliente"),
      },
    });
    return current.startsAt;
  });
}
