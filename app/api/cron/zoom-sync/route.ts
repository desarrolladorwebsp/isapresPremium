import { runZoomCron } from "@/lib/zoom/cron";
import { syncZoomMeetings } from "@/lib/zoom/sync";

export const maxDuration = 120;

export async function GET(request: Request) {
  return runZoomCron(request, syncZoomMeetings);
}
