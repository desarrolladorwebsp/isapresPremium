import { prisma } from "@/lib/prisma";
import { earlyJoinEnabled, ZOOM_EARLY_JOIN_MS, ZoomApiError } from "./client";
import { isDirectZoomEnabled } from "./config";
import { apiForMeeting, ZOOM_ACCESS_PREFIX, lockZoom } from "./meeting-store";

// The job persists across restarts. The same key schedules closing after opening.
export async function syncZoomAccess(clock = () => new Date()) {
  const stats = { opened: 0, closed: 0, failed: 0 };
  if (!earlyJoinEnabled() || !isDirectZoomEnabled()) return stats;
  const due = await prisma.appMeta.findMany({
    where: { key: { startsWith: ZOOM_ACCESS_PREFIX }, value: { lte: clock().toISOString() } },
    orderBy: { value: "asc" },
  });
  async function processBooking({ key, value }: { key: string; value: string }) {
    try {
      const outcome = await prisma.$transaction(async db => {
        const id = key.slice(ZOOM_ACCESS_PREFIX.length);
        const row = await db.zoomMeeting.findUnique({ where: { id }, select: { clientId: true } });
        if (row) await lockZoom(db, "client:" + row.clientId);
        if ((await db.appMeta.findUnique({ where: { key } }))?.value !== value) return;
        const meeting = await db.zoomMeeting.findUnique({ where: { id } });
        if (!meeting?.meetingId || !meeting.joinUrl || meeting.status === "CANCELED") {
          await db.appMeta.delete({ where: { key } });
          return;
        }
        const now = clock();
        const open = meeting.status === "SCHEDULED" && now < meeting.endsAt &&
          +now >= +meeting.startsAt - ZOOM_EARLY_JOIN_MS;
        try {
          await apiForMeeting(meeting).setMeetingAccess(meeting.meetingId, id, meeting.startsAt, meeting.joinUrl, open);
        } catch (error) {
          if (!(error instanceof ZoomApiError && error.meetingMissing)) throw error;
          await db.appMeta.delete({ where: { key } });
          return;
        }
        if (open) {
          await db.appMeta.update({ where: { key }, data: { value: meeting.endsAt.toISOString() } });
          return "opened";
        }
        await db.appMeta.delete({ where: { key } });
        return "closed";
      }, { timeout: 40000 });
      if (outcome) stats[outcome]++;
    } catch {
      stats.failed++;
    }
  }
  // One simultaneous opening per team. Keep a slow Zoom account from delaying the other two.
  for (let i = 0; i < due.length; i += 3) {
    await Promise.all(due.slice(i, i + 3).map(processBooking));
  }
  return stats;
}
