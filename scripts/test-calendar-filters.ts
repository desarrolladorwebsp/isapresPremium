import assert from "node:assert/strict";
import { filterCalendarEvents } from "@/lib/executive/calendar-filters";
import type { CalendarCallEvent, CalendarMeetingStatus } from "@/types/calendar";

const meeting: CalendarCallEvent = {
  id: "active", clientId: "client", clientName: "Demo", title: "Zoom", kind: "call",
  startsAt: "2026-12-17T15:00:00Z", meetingStatus: "CONFIRMED",
  scheduledById: "ana", scheduledByName: "Ana",
  assignedExecutiveId: "luis", assignedExecutiveName: "Luis",
};
const legacy = { ...meeting, id: "legacy", scheduledById: null };
const reminder: CalendarCallEvent = { ...meeting, id: "note", kind: "reminder", meetingStatus: undefined };
const events = [meeting, legacy, reminder];
const all = filterCalendarEvents(events, null, "");
assert.deepEqual(all.visible, events);
assert.deepEqual(all.executives.map(e => e.label), ["Ana", "Luis"]);
const [ana, luis] = all.executives;
assert.deepEqual(filterCalendarEvents(events, ana, "CONFIRMED").visible, [meeting, legacy]);
assert.deepEqual(filterCalendarEvents(events, luis, "").visible, [reminder]);
assert.equal(filterCalendarEvents(events, luis, "CONFIRMED").visible.length, 0);
assert.deepEqual(filterCalendarEvents([], ana, "").executives, [ana]);
const day = filterCalendarEvents([legacy], ana, "");
assert.deepEqual(day.visible, [legacy]);
assert.deepEqual(day.executives, [ana]);
const historical = filterCalendarEvents([legacy], null, "").executives[0];
const week = filterCalendarEvents(events, historical, "");
assert.equal(week.selectedValue, ana.value);
assert.deepEqual(week.visible, [meeting, legacy]);
const duplicate = { ...meeting, id: "other", scheduledById: "other" };
const ambiguous = filterCalendarEvents([...events, duplicate], ana, "");
assert.deepEqual(ambiguous.visible, [meeting]);
assert.equal(new Set(ambiguous.executives.map(e => e.label)).size, 4);
const statuses: CalendarMeetingStatus[] = ["PENDING", "REMINDER_SENT", "CONFIRMED", "CANCELED", "COMPLETED", "NO_SHOW"];
const meetings = statuses.map(meetingStatus => ({ ...meeting, id: meetingStatus, meetingStatus }));
for (const status of statuses) {
  const filtered = filterCalendarEvents([...meetings, reminder], ana, status);
  assert.deepEqual(filtered.visible.map(e => e.id), [status]);
}
const zoom = { ...meeting, contactMethod: "ZOOM" as const };
const whatsapp = { ...meeting, id: "wa", contactMethod: "WHATSAPP" as const, meetingStatus: "PENDING" as const };
const confirmation = { ...zoom, id: "confirm", kind: "confirmation" as const, meetingStatus: undefined };
const activities = [zoom, whatsapp, reminder, confirmation, meeting];
assert.deepEqual(filterCalendarEvents(activities, null, "").visible, activities);
assert.deepEqual(filterCalendarEvents(activities, ana, "CONFIRMED", "ZOOM").visible, [zoom]);
assert.deepEqual(filterCalendarEvents(activities, ana, "PENDING", "WHATSAPP").visible, [whatsapp]);
assert.deepEqual(filterCalendarEvents(activities, null, "", "REMINDER").visible, [reminder]);
assert.deepEqual(filterCalendarEvents(activities, null, "", "ZOOM").visible, [zoom]);
assert.deepEqual(filterCalendarEvents(activities, luis, "", "ZOOM").visible, []);
assert.deepEqual(filterCalendarEvents(activities, ana, "CONFIRMED", "WHATSAPP").visible, []);
console.log("OK filtros de calendario, historial, homónimos y seis estados de reunión");
