import { runZoomCron } from "@/lib/zoom/cron";
import { sendDueZoomReminders } from "@/lib/zoom/reminders";

export const maxDuration = 60;

export async function GET(request: Request) {
  return runZoomCron(request, sendDueZoomReminders);
}
