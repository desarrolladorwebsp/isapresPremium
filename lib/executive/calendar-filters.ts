import type { CalendarCallEvent, CalendarMeetingStatus } from "@/types/calendar";

export const STATUS_LABELS = {
  PENDING: "Pendiente de confirmación",
  REMINDER_SENT: "Recordatorio enviado",
  CONFIRMED: "Reserva confirmada",
  CANCELED: "Cancelada",
  COMPLETED: "Realizada",
  NO_SHOW: "No asistió",
} satisfies Record<CalendarMeetingStatus, string>;

export const ACTIVITY_LABELS = {
  WHATSAPP: "WhatsApp",
  ZOOM: "Zoom",
  REMINDER: "Recordatorio",
} as const;
export type CalendarActivity = keyof typeof ACTIVITY_LABELS;

export function calendarActivity(event: CalendarCallEvent): CalendarActivity | null {
  if (event.kind === "reminder") return "REMINDER";
  // The preliminary confirmation call is a task, not a second meeting.
  if (event.kind !== "call") return null;
  if (event.contactMethod === "WHATSAPP") return "WHATSAPP";
  return event.contactMethod === "ZOOM" || event.zoomBookingId || event.zoomJoinUrl || event.calendlyTeam
    ? "ZOOM" : null;
}

export function calendarExecutiveName(event: CalendarCallEvent) {
  return event.kind === "call"
    ? event.scheduledByName?.trim() || "Autor sin registrar"
    : event.assignedExecutiveName?.trim() || "Sin asignar";
}

function executiveId(event: CalendarCallEvent) {
  return event.kind === "call" ? event.scheduledById : event.assignedExecutiveId;
}

export type CalendarExecutive = { value: string; label: string; name: string };

/** Only use staff visible in this calendar. Older bookings may only have a name. */
export function filterCalendarEvents(
  events: CalendarCallEvent[],
  selected: CalendarExecutive | null,
  status: CalendarMeetingStatus | "",
  activity: CalendarActivity | "" = "",
) {
  const idsByName = new Map<string, Set<string>>();
  function register(name: string, id?: string | null) {
    if (!id) return;
    const ids = idsByName.get(name) ?? new Set<string>();
    ids.add(id);
    idsByName.set(name, ids);
  }
  // A day may contain only a legacy booking even if the week included a staff ID.
  if (selected?.value.startsWith("staff:")) register(selected.name, selected.value.slice(6));
  for (const event of events) register(calendarExecutiveName(event), executiveId(event));

  function keyFor(name: string, staffId?: string | null) {
    const ids = idsByName.get(name);
    const id = staffId || (ids?.size === 1 ? [...ids][0] : null);
    return id ? `staff:${id}` : `name:${name}`;
  }
  const selectedValue = selected?.value.startsWith("name:")
    ? keyFor(selected.name)
    : selected?.value ?? "";

  const options = new Map<string, string>();
  const visible = events.filter(event => {
    const name = calendarExecutiveName(event);
    const key = keyFor(name, executiveId(event));
    options.set(key, name);
    return (!selectedValue || selectedValue === key) && (!status || event.meetingStatus === status) &&
      (!activity || calendarActivity(event) === activity);
  });
  // Keep the selected filter available even in a period without matching events.
  if (selected && !options.has(selectedValue)) options.set(selectedValue, selected.name);
  const executives = Array.from(options, ([value, name]) => {
    const ids = idsByName.get(name);
    const label = ids && ids.size > 1
      ? `${name} (${value.startsWith("staff:") ? [...ids].sort().indexOf(value.slice(6)) + 1 : "historial"})`
      : name;
    return { value, label, name };
  })
    .sort((a, b) => a.label.localeCompare(b.label, "es"));
  return { visible, executives, selectedValue };
}
