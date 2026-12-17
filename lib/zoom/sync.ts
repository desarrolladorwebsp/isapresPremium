import { prisma } from "@/lib/prisma";
import { isExecutiveSubscriptionAllowingAccess } from "@/lib/auth/subscription";
import { canUseZoomExecutiveWorkflow } from "@/lib/auth/staff-role";
import { redirectClientToIsapresPremium } from "@/lib/api/client-pipeline-store";
import { isDirectZoomEnabled } from "./config";
import { changeDirectZoomMeeting, lookupPendingZoom, RECOVERY_GRACE_MS } from "./meeting-store";

// This internal job only reads Zoom. Writes to the CRM go through the same
// client/team locks as manual refresh. Never create another remote booking here.
export async function syncZoomMeetings() {
  const stats = { checked: 0, released: 0, recovered: 0, failed: 0 };
  if (!isDirectZoomEnabled()) return stats;
  const rows = await prisma.zoomMeeting.findMany({
    where: { OR: [
      { status: "SCHEDULED", endsAt: { gte: new Date() } },
      { status: "CREATING", updatedAt: { lte: new Date(Date.now() - RECOVERY_GRACE_MS) } },
    ] },
    orderBy: { startsAt: "asc" },
  });
  for (const row of rows) {
    stats.checked++;
    try {
      if (row.status === "SCHEDULED") {
        await changeDirectZoomMeeting({
          meetingId: row.id, clientId: row.clientId,
          actor: { isAdmin: true, executiveAccountId: "zoom-sync", name: "Sincronización Zoom" },
        });
        continue;
      }
      const remote = await lookupPendingZoom(row);
      if (!remote) {
        stats.released++;
        continue;
      }
      const staff = row.scheduledById && await prisma.staffAccount.findUnique({
        where: { id: row.scheduledById },
        select: { id: true, fullName: true, active: true, executiveKind: true, role: true, subscriptionStatus: true, subscriptionExpiresAt: true },
      });
      if (!staff || !staff.active || (staff.role === "EXECUTIVE" && !isExecutiveSubscriptionAllowingAccess({
        ...staff, subscriptionStatus: staff.subscriptionStatus ?? "TRIAL",
      }))) {
        stats.failed++;
        continue;
      }
      const actor = {
        isAdmin: staff.role === "ADMIN", executiveAccountId: staff.id,
        executiveKind: staff.executiveKind, name: staff.fullName,
      };
      if (row.redirectTargetId) {
        await redirectClientToIsapresPremium(row.clientId, {
          contactMethod: "ZOOM", executiveAccountId: row.redirectTargetId, zoomTeam: row.team,
          appointmentAt: row.startsAt.toISOString(),
        }, { ...actor, canRunZoomWorkflow: canUseZoomExecutiveWorkflow(staff.executiveKind) || staff.executiveKind === "ISAPRES" }, row.id);
      } else {
        await changeDirectZoomMeeting({ clientId: row.clientId, meetingId: row.id, actor });
      }
      stats.recovered++;
    } catch {
      // An API/permissions error is not evidence of cancellation. Retry next cycle.
      stats.failed++;
    }
  }
  return stats;
}
