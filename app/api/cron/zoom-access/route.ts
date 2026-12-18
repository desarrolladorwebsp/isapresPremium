import { syncZoomAccess } from "@/lib/zoom/access";
import { runZoomCron } from "@/lib/zoom/cron";

export const maxDuration = 120;

export async function GET(request: Request) {
  return runZoomCron(request, async () => {
    const stats = await syncZoomAccess();
    if (stats.failed) console.warn("Accesos Zoom por reintentar", stats.failed);
    if (stats.opened || stats.closed) console.info("Accesos Zoom", stats);
    return stats;
  });
}
