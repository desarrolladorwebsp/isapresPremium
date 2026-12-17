import { santiagoDateKey } from "@/lib/client-pipeline/agenda-urgency";

export const ZOOM_MEETING_DURATION_MINUTES = 30;

export function endOfMeeting(startsAt: Date) {
  return new Date(startsAt.getTime() + ZOOM_MEETING_DURATION_MINUTES * 60_000);
}

const clock = new Intl.DateTimeFormat("es-CL", {
  timeZone: "America/Santiago", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function meetingTime(date: Date) {
  return clock.format(date);
}

export function meetingLocalValue(iso?: string | null) {
  if (!iso) return "";
  const date = new Date(iso);
  const day = santiagoDateKey(date);
  return day ? day + "T" + meetingTime(date) : "";
}

/** Interpret the wall clock in Santiago, regardless of the device zone. Reject DST gaps. */
export function meetingInstant(value: string): Date | null {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return null;
  const wall = Date.parse(value + ":00Z");
  if (!Number.isFinite(wall)) return null;
  let instant = wall;
  for (let i = 0; i < 3; i++) {
    const local = meetingLocalValue(new Date(instant).toISOString());
    if (local === value) return new Date(instant);
    instant += wall - Date.parse(local + ":00Z");
  }
  return null;
}

export function moveMeetingDay(day: string, delta: number) {
  const date = new Date(day + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

export function meetingDayStart(day: string) {
  // Chile's spring clock change can skip midnight.
  return meetingInstant(day + "T00:00") ?? meetingInstant(day + "T01:00")!;
}
