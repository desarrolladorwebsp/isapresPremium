import assert from "node:assert/strict";
import { arrangeMeetings } from "@/components/executive/meeting-day-agenda";
import { endOfMeeting, meetingDayStart, meetingInstant, meetingLocalValue, moveMeetingDay } from "@/lib/zoom/schedule";

for (const [local, utc] of [
  ["2026-12-17T14:00", "2026-12-17T17:00:00.000Z"],
  ["2026-07-17T14:00", "2026-07-17T18:00:00.000Z"],
]) {
  const start = meetingInstant(local);
  assert.ok(start);
  assert.equal(start.toISOString(), utc);
  assert.equal(meetingLocalValue(utc), local);
  assert.equal(endOfMeeting(start).getTime() - start.getTime(), 30 * 60_000);
}

assert.equal(meetingInstant("2026-09-06T00:30"), null);
assert.equal(meetingLocalValue(meetingDayStart("2026-09-06").toISOString()), "2026-09-06T01:00");
assert.equal(moveMeetingDay("2026-12-31", 1), "2027-01-01");

// Three overlapping meetings, one back-to-back and one after a long gap.
const blocks = arrangeMeetings([30, 0, 10, 15, 180].map((minutes) => ({
  start: minutes * 60_000, id: String(minutes), name: "Demo", executive: "Ejecutivo",
})));
assert.deepEqual(blocks.map((block) => block.cards.map((card) => card.lane)), [[0, 1, 2, 0], [0]]);
console.log("OK agenda de reuniones, 30 minutos, hora de Chile y citas simultáneas.");
