import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { GET, POST, PATCH, DELETE } from "@/app/api/executive/clients/[id]/zoom-meeting/route";
import { PATCH as patchPipeline } from "@/app/api/executive/clients/[id]/pipeline/route";
import { POST as confirmCall } from "@/app/api/executive/clients/[id]/confirm-call/route";
import { POST as redirectPremium } from "@/app/api/executive/clients/[id]/redirect-premium/route";
import { syncZoomMeetings } from "@/lib/zoom/sync";
import { sendDueZoomReminders } from "@/lib/zoom/reminders";
import { POST as confirmAttendance } from "@/app/api/zoom/confirmar/route";
import { GET as reminderCron } from "@/app/api/cron/zoom-reminders/route";
import { cancellationWhatsApp } from "@/lib/email/zoom-reminder";
import { countExecutiveAgendaStats } from "@/lib/client-pipeline/agenda-stats";
import { santiagoDateKey } from "@/lib/client-pipeline/agenda-urgency";
import { buildAdminReports } from "@/lib/executive/admin-reports";
import { readCalendarCallEvents } from "@/lib/api/calendar-store";
import { AUTH_REALM, STAFF_SESSION_COOKIE } from "@/lib/auth/constants";
import { createSessionToken } from "@/lib/auth/jwt";
import { CALENDLY_TEAM_IDS } from "@/lib/calendly/labels";
import { resolveDatabaseTargets } from "@/lib/db/resolve-database-env.mjs";
import { prisma } from "@/lib/prisma";
import { syncZoomAccess } from "@/lib/zoom/access";
import { GET as accessCron } from "@/app/api/cron/zoom-access/route";
import type { ZoomMeetingOptions, ZoomMeetingRecord } from "@/types/zoom-meeting";
import type { UserRecord } from "@/types/user";

type FixtureMeeting = {
  id: number; start_time: string; duration: number; join_url: string; agenda: string;
  settings: { join_before_host: boolean; waiting_room: boolean; jbh_time: number };
};
function expectedAccess(open: boolean) {
  return open
    ? { join_before_host: true, jbh_time: 5, waiting_room: false }
    : { join_before_host: false, waiting_room: true };
}
const hosted = new Map<string, Map<number, FixtureMeeting>>();
let providerCreates = 0;
let loseCreationResponse = false;
let providerOffline = false;
const realFetch = globalThis.fetch;
const emails: { to: string; text: string; html?: string; attachments?: object[] }[] = [];
let rejectEmail = false;
let keepPreviousTime = false;

function scheduledTime(init: RequestInit | undefined) {
  const { start_time, timezone } = JSON.parse(String(init?.body));
  assert.match(start_time, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.equal(timezone, "America/Santiago");
  return start_time as string;
}

function fakeZoom(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input));
  const headers = new Headers(init?.headers);
  if (url.href === "https://api.resend.com/emails") {
    assert.equal(headers.get("authorization"), "Bearer re_mock_key");
    assert.ok(headers.get("idempotency-key"));
    emails.push(JSON.parse(String(init?.body)));
    return Promise.resolve(rejectEmail
      ? Response.json({ message: "Simulated failure", name: "validation_error" }, { status: 422 })
      : Response.json({ id: "simulated" }));
  }
  if (url.href === "https://zoom.us/oauth/token") {
    const accountId = new URLSearchParams(String(init?.body)).get("account_id");
    assert.ok(accountId?.startsWith("qa-account-"));
    const team = accountId.replace("qa-account-", "");
    assert.equal(headers.get("Authorization"), `Basic ${Buffer.from(`qa-client-${team}:qa-secret-${team}`).toString("base64")}`);
    return Promise.resolve(Response.json({ access_token: `token-${team}` }));
  }
  assert.equal(url.origin, "https://api.zoom.us", "No external calls in this test");
  const team = headers.get("Authorization")?.replace("Bearer token-", "");
  assert.ok(team && hosted.has(team), "Correct account credentials for every request");
  if (providerOffline) return Promise.resolve(Response.json({ code: 500 }, { status: 503 }));
  const meetings = hosted.get(team)!;
  if (url.pathname.startsWith("/v2/users/")) {
    assert.equal(decodeURIComponent(url.pathname), `/v2/users/${team.toLowerCase()}@example.invalid/meetings`);
    if (init?.method === "GET") return Promise.resolve(Response.json({ meetings: [...meetings.values()] }));
    assert.equal(init?.method, "POST");
    const start_time = scheduledTime(init);
    const { duration, agenda, settings } = JSON.parse(String(init.body));
    assert.equal(JSON.parse(String(init.body)).default_password, true);
    assert.deepEqual(settings, { use_pmi: false, ...expectedAccess(Date.parse(start_time) <= Date.now() + 300000) });
    assert.equal(duration, 30);
    const id = 22345678900 + ++providerCreates;
    const meeting = { id, start_time, duration, agenda, join_url: `https://zoom.us/j/${id}?pwd=test`,
      settings: { ...settings, jbh_time: 0 } };
    meetings.set(id, meeting);
    if (loseCreationResponse) {
      loseCreationResponse = false;
      return Promise.reject(new Error("Synthetic timeout after creation"));
    }
    return Promise.resolve(Response.json({ ...meeting, start_url: "private-host-link" }));
  }
  const id = Number(url.pathname.split("/").at(-1));
  const meeting = meetings.get(id);
  if (!meeting) return Promise.resolve(Response.json({ code: 3001 }, { status: 404 }));
  if (init?.method === "PATCH") {
    const body = JSON.parse(String(init.body));
    if (body.start_time) {
      assert.equal(body.duration, 30);
      assert.deepEqual(body.settings, expectedAccess(Date.parse(body.start_time) <= Date.now() + 300000));
      if (!keepPreviousTime) meeting.start_time = scheduledTime(init);
    } else {
      assert.deepEqual(body.settings, expectedAccess(body.settings.join_before_host));
    }
    Object.assign(meeting.settings, body.settings, { jbh_time: 0 });
    return Promise.resolve(new Response(null, { status: 204 }));
  }
  if (init?.method === "DELETE") {
    meetings.delete(id);
    return Promise.resolve(new Response(null, { status: 204 }));
  }
  return Promise.resolve(Response.json({ ...meeting, start_url: "private-host-link" }));
}

async function main() {
  const target = resolveDatabaseTargets();
  const url = new URL(target.pooled);
  assert.equal(target.useProd, false);
  process.env.APP_ENV = "development";
  assert.match(url.searchParams.get("schema") ?? "", /^qa_zoom_[a-z0-9]+$/);
  process.env.AUTH_SECRET = randomBytes(32).toString("hex");
  process.env.ZOOM_DIRECT_ENABLED = "true";
  process.env.ZOOM_WORKFLOW_KINDS = "ZOOM,ISAPRES_PREMIUM";
  for (const team of CALENDLY_TEAM_IDS) {
    process.env[`ZOOM_${team}_ACCOUNT_ID`] = `qa-account-${team}`;
    process.env[`ZOOM_${team}_CLIENT_ID`] = `qa-client-${team}`;
    process.env[`ZOOM_${team}_CLIENT_SECRET`] = `qa-secret-${team}`;
    process.env[`ZOOM_${team}_HOST_USER`] = `${team.toLowerCase()}@example.invalid`;
    hosted.set(team, new Map());
  }
  process.env.RESEND_API_KEY = "re_mock_key";
  globalThis.fetch = fakeZoom;
  process.env.ZOOM_EMAIL_MODE = "send";

  const [admin, executive] = await Promise.all([
    prisma.staffAccount.create({ data: {
      email: "qa-admin@example.invalid", fullName: "QA Administrador", role: "ADMIN", passwordHash: "fixture",
    } }),
    prisma.staffAccount.create({ data: {
      email: "qa-premium@example.invalid", fullName: "QA Premium", role: "EXECUTIVE",
      executiveKind: "ISAPRES_PREMIUM", passwordHash: "fixture", onboardingCompleted: true,
      subscriptionStatus: "ACTIVE", subscriptionExpiresAt: new Date(Date.now() + 86400_000),
    } }),
  ]);
  const cookie = STAFF_SESSION_COOKIE + "=" + await createSessionToken({
    accountId: admin.id, realm: AUTH_REALM.admin, email: admin.email,
  });
  const outsiderCookie = STAFF_SESSION_COOKIE + "=" + await createSessionToken({
    accountId: executive.id, realm: AUTH_REALM.executive, email: executive.email,
  });
  const startsAt = new Date(Math.ceil((Date.now() + 86400_000) / 60_000) * 60_000);
  const later = new Date(startsAt.getTime() + 3600_000);
  const reminder = new Date(startsAt.getTime() - 3600_000);
  const ids = Array.from({ length: 6 }, (_, i) => `qa-client-${i + 1}`);
  await prisma.user.createMany({ data: ids.map((id, i) => ({
    id, email: `${id}@example.invalid`, fullName: `Cliente QA ${i + 1}`,
    assignedExecutiveId: i === 0 ? admin.id : executive.id, reminderAt: reminder, reminderNote: "Recordatorio QA",
  })) });
  const [firstId, , thirdId, conflictingId, timeoutId, redirectId] = ids;

  type Handler = typeof GET;
  function call(handler: Handler, id: string, method: string, body?: object, session = cookie) {
    return handler(new Request(`http://localhost/api/executive/clients/${id}/zoom-meeting`, {
      method,
      headers: { Cookie: session, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    }), { params: Promise.resolve({ id }) });
  }
  async function read<T>(response: Response, status = 200) {
    const body = await response.json();
    assert.equal(response.status, status, JSON.stringify(body));
    return body as T;
  }

  const configs = await read<ZoomMeetingOptions>(await call(GET, firstId, "GET"));
  assert.deepEqual(configs.teams.map((team) => team.ready), [true, true, true]);
  assert.ok(!JSON.stringify(configs).includes("qa-secret"));
  await read(await call(GET, firstId, "GET", undefined, ""), 401);
  await read(await call(POST, firstId, "POST", { team: "EQUIPO_1", startsAt: startsAt.toISOString() }, outsiderCookie), 403);
  assert.equal(providerCreates, 0);

  const scheduled = await Promise.all(CALENDLY_TEAM_IDS.map(async (team, index) => read<{
    meeting: ZoomMeetingRecord; client: UserRecord;
  }>(await call(POST, ids[index]!, "POST", { team, startsAt: startsAt.toISOString() }))));
  assert.equal(providerCreates, 3);
  assert.equal(new Set(scheduled.map(({ meeting }) => meeting.joinUrl)).size, 3);
  assert.deepEqual(scheduled.map(({ meeting }) => meeting.team), CALENDLY_TEAM_IDS);
  assert.ok(scheduled.every(({ meeting, client }) => meeting.startsAt === startsAt.toISOString() && client.reminderAt === reminder.toISOString()));
  const [first, second, third] = scheduled;
  process.env.CRON_SECRET = randomBytes(32).toString("hex");
  const accessUrl = "http://localhost/api/cron/zoom-access";
  assert.equal((await accessCron(new Request(accessUrl))).status, 401);
  const accessResponse = await accessCron(new Request(accessUrl, {
    headers: { Authorization: "Bearer " + process.env.CRON_SECRET },
  }));
  assert.deepEqual(await accessResponse.json(), { opened: 0, closed: 0, failed: 0 });
  const checkAccess = (open: boolean) => {
    for (const meetings of hosted.values()) {
      assert.equal(meetings.size, 1);
      const [meeting] = meetings.values();
      assert.equal(meeting.settings.join_before_host, open);
      assert.equal(meeting.settings.waiting_room, !open);
    }
  };
  const accessAt = (offset: number) => syncZoomAccess(() => new Date(+startsAt + offset));
  assert.deepEqual(await accessAt(-300001), { opened: 0, closed: 0, failed: 0 });
  checkAccess(false);
  providerOffline = true;
  assert.deepEqual(await accessAt(-300000), { opened: 0, closed: 0, failed: 3 });
  providerOffline = false;
  checkAccess(false);
  assert.deepEqual(await accessAt(-300000), { opened: 3, closed: 0, failed: 0 });
  checkAccess(true);
  assert.equal((await accessAt(-1000)).opened, 0);
  assert.deepEqual(await accessAt(30 * 60000), { opened: 0, closed: 3, failed: 0 });
  checkAccess(false);
  function checkKpis(clients: UserRecord[], count: number) {
    const stats = countExecutiveAgendaStats({ clients, executiveId: null, isAdmin: true });
    const reports = buildAdminReports({ clients, period: { kind: "range",
      fromDay: santiagoDateKey(new Date(Date.now() - 86400_000))!, toDay: santiagoDateKey(later)! }, selectedExecutiveIds: [] });
    assert.equal(stats.items.upcoming.filter(item => item.kind === "meeting").length, count);
    assert.equal(reports.totals.zoomUpcoming, count);
  }
  checkKpis(scheduled.map(entry => entry.client), 3);
  async function availability(id: string, offsetMinutes: number, session = cookie, status = 200) {
    const at = new Date(+startsAt + offsetMinutes * 60_000).toISOString();
    const result = await GET(new Request(`http://localhost/api/executive/clients/${id}/zoom-meeting?availabilityAt=${at}`, {
      headers: { Cookie: session },
    }), { params: Promise.resolve({ id }) });
    return read<{ busyTeams: string[] }>(result, status);
  }
  const occupied = await availability(conflictingId, 0, outsiderCookie);
  assert.deepEqual(Object.keys(occupied), ["busyTeams"]);
  assert.deepEqual(occupied.busyTeams.sort(), [...CALENDLY_TEAM_IDS]);
  assert.deepEqual((await availability(firstId, 0)).busyTeams.sort(), ["EQUIPO_2", "EQUIPO_3"]);
  assert.deepEqual((await availability(conflictingId, 30)).busyTeams, []);
  assert.deepEqual((await availability(conflictingId, -30)).busyTeams, []);
  assert.equal((await availability(conflictingId, 29)).busyTeams.length, 3);
  await availability(firstId, 0, outsiderCookie, 403);
  const calendar = () => readCalendarCallEvents({ from: reminder, to: new Date(later.getTime() + 3600_000), executiveAccountId: null });
  const calendarWithHistory = (executiveAccountId: string | null = null) => readCalendarCallEvents({
    from: new Date(Date.now() - 86400_000), to: new Date(later.getTime() + 3600_000), executiveAccountId, includeHistory: true,
  });
  const calls = (await calendar()).filter((event) => event.kind === "call");
  assert.ok(calls.every((event) => event.scheduledById === admin.id && event.scheduledByName === admin.fullName && event.zoomBookingId));
  assert.ok(calls.every((event) => event.meetingStatus === "CONFIRMED"));
  assert.equal(calls.find((event) => event.clientId === firstId)?.assignedExecutiveName, admin.fullName);
  assert.deepEqual(calls.map((event) => event.zoomTeam).sort(), [...CALENDLY_TEAM_IDS].sort());

  // Older bookings only have the original creation entry in the client history.
  await prisma.zoomMeeting.update({ where: { id: first.meeting.id }, data: { scheduledById: null, scheduledByName: null } });
  assert.equal((await calendar()).find(e => e.id === firstId)?.scheduledByName, admin.fullName);

  await read(await call(POST, firstId, "POST", { team: "EQUIPO_1", startsAt: startsAt.toISOString() }));
  await read(await call(POST, conflictingId, "POST", { team: "EQUIPO_1", startsAt: startsAt.toISOString() }), 409);
  await read(await call(POST, conflictingId, "POST", { team: "EQUIPO_1", startsAt: reminder.toISOString().slice(0, 16) }), 400);
  assert.equal(providerCreates, 3, "Retries and overlaps must not create duplicates");
  await read(await call(DELETE, firstId, "DELETE", { meetingId: second.meeting.id }), 404);
  await read(await call(patchPipeline, firstId, "PATCH", { nextCallAt: later.toISOString() }), 409);

  await prisma.user.update({ where: { id: firstId }, data: { confirmationCallAt: new Date(startsAt.getTime() - 600_000) } });
  assert.equal((await calendarWithHistory()).find((event) => event.id === firstId)?.meetingStatus, "PENDING");
  await read(await call(PATCH, firstId, "PATCH", {
    action: "reschedule", meetingId: first.meeting.id, startsAt: later.toISOString(),
  }), 409);
  await read(await call(DELETE, firstId, "DELETE", { meetingId: first.meeting.id }), 409);
  for (const payload of [
    { pipelineStatus: "PERDIDO" },
    { pipelineStatus: "PAUSADO", manualStatusChange: true, statusChangeNote: "QA", pauseReason: "QA",
      pauseUntilMonth: new Date(Date.now() + 60 * 86400_000).toISOString().slice(0, 7) },
    { pipelineStatus: "RECEPCIONADO", closedRecord: { isapre: "QA", closedAt: santiagoDateKey(new Date()) } },
  ]) await read(await call(patchPipeline, firstId, "PATCH", payload), 409);
  const edited = await read<typeof first>(await call(PATCH, firstId, "PATCH", {
    action: "reschedule", meetingId: first.meeting.id, startsAt: later.toISOString(), expectedStart: startsAt.toISOString(),
  }));
  assert.equal(edited.meeting.joinUrl, first.meeting.joinUrl);
  assert.equal(edited.client.confirmationCallAt, new Date(later.getTime() - 600_000).toISOString());
  assert.equal(emails.length, 0);
  const manual = { action: "attendance", meetingId: first.meeting.id, expectedStart: later.toISOString(), status: "CONFIRMED" };
  await read(await call(PATCH, firstId, "PATCH", manual, outsiderCookie), 403);
  await read(await call(PATCH, firstId, "PATCH", { ...manual, expectedStart: startsAt.toISOString() }), 409);
  for (const status of ["CANCELED", "REMINDER_SENT", "SCHEDULED"]) {
    await read(await call(PATCH, firstId, "PATCH", { ...manual, status }), 400);
  }
  for (const status of ["COMPLETED", "NO_SHOW"]) {
    await read(await call(PATCH, firstId, "PATCH", { ...manual, status }), 409);
  }
  const manualResult = await read<typeof first>(await call(PATCH, firstId, "PATCH", manual));
  checkKpis([manualResult.client], 1);
  assert.equal(manualResult.client.confirmationCallAt, null);
  const manualEvent = (await calendar()).find(e => e.id === firstId)!;
  assert.equal(manualEvent.meetingStatus, "CONFIRMED");
  assert.ok(manualEvent.manualConfirmedAt && !manualEvent.clientConfirmedAt);
  await read(await call(PATCH, firstId, "PATCH", manual), 409);
  const firstRemote = [...hosted.get("EQUIPO_1")!.values()][0]!;
  assert.equal(Date.parse(firstRemote.start_time), later.getTime());
  await read(await call(DELETE, firstId, "DELETE", {
    meetingId: first.meeting.id, expectedStart: startsAt.toISOString(),
  }), 409);
  assert.equal(hosted.get("EQUIPO_1")!.size, 1, "An obsolete calendar must not cancel a rescheduled booking");
  firstRemote.start_time = startsAt.toISOString();
  const refreshed = await read<typeof first>(await call(PATCH, firstId, "PATCH", { action: "refresh", meetingId: first.meeting.id }));
  assert.equal(refreshed.client.nextCallAt, startsAt.toISOString());
  assert.ok(!(await calendar()).find(e => e.id === firstId)?.manualConfirmedAt);

  await read(await call(DELETE, firstId, "DELETE", { meetingId: first.meeting.id, expectedStart: startsAt.toISOString() }));
  await read(await call(DELETE, firstId, "DELETE", { meetingId: first.meeting.id }));
  assert.equal(hosted.get("EQUIPO_1")!.size, 0);
  assert.deepEqual((await calendar()).filter((event) => event.clientId === firstId).map((event) => event.kind), ["reminder"]);
  assert.equal(await prisma.zoomMeeting.count({ where: { clientId: firstId, status: "CANCELED" } }), 1);

  const done = { nextCallAt: null, completeZoomMeeting: true, expectedMeetingStart: startsAt.toISOString() };
  await read(await call(patchPipeline, thirdId, "PATCH", done), 409);
  assert.ok((await availability(conflictingId, 0)).busyTeams.includes("EQUIPO_3"));
  const past = new Date(Date.now() - 3600_000);
  await prisma.zoomMeeting.update({ where: { id: third.meeting.id }, data: { startsAt: past, endsAt: new Date(+past + 1800_000) } });
  await prisma.user.update({ where: { id: thirdId }, data: { nextCallAt: past } });
  await read(await call(patchPipeline, thirdId, "PATCH", done), 409);
  const finished = await read<UserRecord>(await call(patchPipeline, thirdId, "PATCH", { ...done, expectedMeetingStart: past.toISOString() }));
  checkKpis([finished, second.client], 1);
  assert.equal(await prisma.zoomMeeting.count({ where: { clientId: thirdId, status: "COMPLETED" } }), 1);
  assert.equal(hosted.get("EQUIPO_3")!.size, 1, "Completion must preserve the remote meeting record");
  assert.ok(third.meeting.joinUrl);
  const closed = (await calendarWithHistory()).filter((event) => event.kind === "call");
  assert.equal(closed.length, 3);
  const canceled = closed.find((event) => event.clientId === firstId);
  assert.equal(canceled?.meetingStatus, "CANCELED");
  assert.equal(canceled.startsAt, startsAt.toISOString());
  assert.equal(canceled.zoomJoinUrl, null);
  assert.equal(canceled.scheduledByName, admin.fullName);
  assert.equal(canceled.zoomBookingId, null);
  const completed = closed.find((event) => event.clientId === thirdId);
  assert.equal(completed?.meetingStatus, "COMPLETED");
  assert.equal(completed.zoomJoinUrl, null);
  assert.equal(completed.assignedExecutiveName, executive.fullName);
  assert.equal(completed.scheduledById, admin.id);
  const own = await calendarWithHistory(executive.id);
  assert.ok(own.every((event) => event.clientId !== firstId));
  assert.ok(own.some((event) => event.id === completed.id));
  assert.ok(own.filter((event) => event.kind !== "call").every((event) => !event.meetingStatus));
  assert.equal((await calendar()).filter((event) => event.kind === "call").length, 1);

  const secondId = ids[1]!;
  const address = "fixture@crm.example.org";
  const change = {
    action: "reschedule", meetingId: second.meeting.id, expectedStart: startsAt.toISOString(),
    startsAt: later.toISOString(), notifyClient: true, expectedEmail: address, note: "nota-privada",
  };
  await read(await call(PATCH, secondId, "PATCH", change, outsiderCookie), 409);
  await prisma.user.update({ where: { id: secondId }, data: { email: address } });
  keepPreviousTime = true;
  await read(await call(PATCH, secondId, "PATCH", change, outsiderCookie), 409);
  keepPreviousTime = false;
  assert.equal(emails.length, 0);
  const success = await read<{ emailStatus: string }>(await call(PATCH, secondId, "PATCH", change, outsiderCookie));
  assert.equal(success.emailStatus, "sent");
  assert.equal(emails.length, 1);
  assert.equal(emails[0].to, address);
  assert.ok(emails[0].text.includes(second.meeting.joinUrl!));
  assert.ok(!emails[0].text.includes("nota-privada"));
  assert.equal((await calendar()).find(e => e.id === secondId)?.scheduledByName, admin.fullName);
  await read(await call(PATCH, secondId, "PATCH", change, outsiderCookie), 409);
  assert.equal(emails.length, 1, "A stale confirmation must not send twice");
  rejectEmail = true;
  const failed = await read<{ emailStatus: string; meeting: ZoomMeetingRecord }>(await call(PATCH, secondId, "PATCH", {
    ...change, expectedStart: later.toISOString(), startsAt: startsAt.toISOString(),
  }));
  assert.equal(failed.emailStatus, "failed");
  assert.equal(failed.meeting.startsAt, startsAt.toISOString(), "Mail failure must not undo the change");
  assert.equal(emails.length, 2);

  loseCreationResponse = true;
  await read(await call(POST, timeoutId, "POST", { team: "EQUIPO_1", startsAt: startsAt.toISOString() }), 502);
  const pending = await read<ZoomMeetingOptions>(await call(GET, timeoutId, "GET"));
  assert.equal(pending.meeting?.status, "CREATING");
  const recovered = await read<typeof first>(await call(PATCH, timeoutId, "PATCH", { action: "refresh", meetingId: pending.meeting?.id }));
  assert.equal(recovered.meeting.status, "SCHEDULED");
  assert.equal(providerCreates, 4);

  rejectEmail = false;
  const inviteTo = "invitado@crm.example.org";
  await prisma.user.update({ where: { id: redirectId }, data: { email: inviteTo } });
  const redirected = await read<UserRecord>(await call(redirectPremium, redirectId, "POST", {
    executiveAccountId: executive.id, contactMethod: "ZOOM", appointmentAt: later.toISOString(), zoomTeam: "EQUIPO_2",
  }));
  assert.equal(redirected.assignedExecutiveId, executive.id);
  assert.equal(redirected.pipelineStatus, "NUEVO");
  assert.equal(redirected.confirmationCallAt, new Date(later.getTime() - 600_000).toISOString());
  assert.equal(providerCreates, 5);
  await read(await call(redirectPremium, redirectId, "POST", {
    executiveAccountId: executive.id, contactMethod: "ZOOM", appointmentAt: later.toISOString(), zoomTeam: "EQUIPO_2",
  }));
  assert.equal(providerCreates, 5);

  assert.equal(emails.length, 3, "Repeated redirect must not send twice");
  assert.equal(emails[2].to, inviteTo);
  assert.ok(emails[2].text.includes(executive.fullName) && emails[2].text.includes("hora de Chile"));
  assert.ok(emails[2].text.includes(redirected.zoomJoinUrl!) && emails[2].text.includes("30 minutos"));
  await read(await call(confirmCall, redirectId, "POST", { expectedStart: startsAt.toISOString() }), 409);
  const confirmed = await read<UserRecord>(await call(confirmCall, redirectId, "POST", { expectedStart: later.toISOString() }));
  assert.equal(confirmed.confirmationCallAt, null);
  assert.equal(confirmed.nextCallAt, later.toISOString());
  assert.equal((await calendar()).find(event => event.id === redirectId)?.meetingStatus, "CONFIRMED");
  checkKpis([confirmed], 1);
  const cancel = { meetingId: second.meeting.id, notifyClient: true, expectedEmail: address, expectedStart: startsAt.toISOString() };
  await read(await call(DELETE, secondId, "DELETE", { ...cancel, expectedEmail: inviteTo }), 409);
  const cancellation = await read<{client: UserRecord; emailStatus: string}>(await call(DELETE, secondId, "DELETE", cancel));
  assert.equal(cancellation.emailStatus, "sent");
  await read(await call(DELETE, secondId, "DELETE", cancel));
  assert.equal(emails.length, 4);
  assert.ok(emails[3].text.includes("Horario cancelado") && !emails[3].text.includes("https:"));
  checkKpis([cancellation.client, finished], 0);

  const live = [...hosted.get("EQUIPO_1")!.values()][0]!;
  live.start_time = later.toISOString();
  await read(await call(DELETE, timeoutId, "DELETE", { meetingId: recovered.meeting.id, expectedStart: startsAt.toISOString() }), 409);
  assert.equal((await syncZoomMeetings()).failed, 0);
  assert.equal((await call(GET, timeoutId, "GET").then(r => r.json())).meeting.startsAt, later.toISOString());
  hosted.get("EQUIPO_1")!.delete(live.id);
  assert.equal((await syncZoomMeetings()).failed, 0);
  assert.equal((await prisma.user.findUniqueOrThrow({where:{id:timeoutId}})).nextCallAt, null);

  loseCreationResponse = true;
  const retry = { team: "EQUIPO_1", startsAt: startsAt.toISOString() };
  await read(await call(POST, timeoutId, "POST", retry), 502);
  hosted.get("EQUIPO_1")!.clear();
  const stuck = await prisma.zoomMeeting.findFirstOrThrow({where:{clientId:timeoutId,status:"CREATING"}});
  await read(await call(PATCH, timeoutId, "PATCH", { action: "refresh", meetingId: stuck.id }), 409);
  await prisma.zoomMeeting.update({where:{id:stuck.id}, data:{updatedAt:new Date(Date.now()-11*60_000)}});
  providerOffline = true;
  assert.ok((await syncZoomMeetings()).failed > 0);
  assert.equal((await prisma.zoomMeeting.findUniqueOrThrow({where:{id:stuck.id}})).status, "CREATING");
  providerOffline = false;
  assert.equal((await syncZoomMeetings()).released, 1);
  assert.equal((await prisma.zoomMeeting.findUniqueOrThrow({where:{id:stuck.id}})).status, "FAILED");
  await prisma.user.update({ where: { id: timeoutId }, data: { email: "directo@crm.example.org" } });
  const invited = await read<typeof first>(await call(POST, timeoutId, "POST", retry));
  await read(await call(POST, timeoutId, "POST", retry));
  assert.equal(emails.length, 5);
  assert.ok(emails[4].text.includes(admin.fullName) && emails[4].text.includes(invited.meeting.joinUrl!));
  checkKpis([invited.client], 1);
  // A worker retry recovers the original remote meeting exactly once, including its original scheduler.
  const workerSlot = { team: "EQUIPO_3", startsAt: later.toISOString() };
  loseCreationResponse = true;
  await read(await call(POST, conflictingId, "POST", workerSlot), 502);
  await prisma.zoomMeeting.updateMany({where:{clientId:conflictingId,status:"CREATING"}, data:{updatedAt:new Date(Date.now()-11*60_000)}});
  const remoteCount = providerCreates;
  assert.equal((await syncZoomMeetings()).recovered, 1);
  assert.equal(providerCreates, remoteCount);
  assert.equal((await prisma.user.findUniqueOrThrow({where:{id:conflictingId}})).nextCallAt?.toISOString(), later.toISOString());
  assert.equal(emails.length, 5);
  process.env.ZOOM_EMAIL_MODE = "simulate";
  const sim = await read<{emailStatus:string}>(await call(DELETE, timeoutId, "DELETE", {
    meetingId: invited.meeting.id, expectedStart: startsAt.toISOString(), notifyClient: true, expectedEmail: invited.client.email,
  }));
  assert.equal(sim.emailStatus, "simulated");
  assert.equal(emails.length, 5);
  process.env.CRON_SECRET = randomBytes(32).toString("hex");
  assert.equal((await reminderCron(new Request("http://localhost/api/cron/zoom-reminders"))).status, 401);
  const slot = new Date(Math.floor(Date.now() / 60000) * 60000 + 19 * 60000);
  await prisma.staffAccount.update({ where: { id: admin.id }, data: { phone: "+56 9 1234 5678" } });
  const scheduledNow = await read<typeof first>(await call(POST, timeoutId, "POST", {
    team: "EQUIPO_1", startsAt: slot.toISOString(),
  }));
  const before = await prisma.user.update({ where: { id: timeoutId }, data: {
    confirmationCallAt: new Date(+slot - 600000),
  } });
  const due = () => new Date(+slot - 20 * 60000);
  const currentEvent = async () => (await calendarWithHistory()).find(e => e.zoomBookingId === scheduledNow.meeting.id);
  assert.equal((await sendDueZoomReminders(() => new Date(+due() - 1))).simulated, 0);
  assert.equal((await sendDueZoomReminders(due)).simulated, 1);
  assert.equal((await currentEvent())?.meetingStatus, "PENDING");
  assert.equal(emails.length, 5);
  process.env.ZOOM_EMAIL_MODE = "send";
  rejectEmail = true;
  assert.equal((await sendDueZoomReminders(due)).failed, 1);
  assert.equal((await currentEvent())?.meetingStatus, "PENDING");
  rejectEmail = false;
  const jobs = await Promise.all([sendDueZoomReminders(due), sendDueZoomReminders(due)]);
  assert.equal(jobs[0].sent + jobs[1].sent, 1);
  assert.equal((await currentEvent())?.meetingStatus, "REMINDER_SENT");
  assert.equal((await sendDueZoomReminders()).sent, 0);
  assert.equal(emails.length, 7);
  const mail = emails.at(-1)!;
  assert.equal(mail.to, before.email);
  assert.ok(mail.html?.includes("cid:isapres-premium-logo") && mail.attachments?.length);
  assert.ok(mail.html.includes("https://wa.me/56912345678?text="));
  assert.equal(cancellationWhatsApp("sin teléfono", slot), null);
  assert.ok(mail.text.includes(scheduledNow.meeting.joinUrl!) && !mail.text.includes("private-host-link"));
  const getToken = () => emails.at(-1)!.text.match(/confirmar-zoom#([\w.-]+)/)![1];
  const confirm = (token: string) => confirmAttendance(new Request("http://localhost/api/zoom/confirmar", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }),
  }));
  const token = getToken();
  assert.equal((await confirm(token.slice(0, -1) + (token.endsWith("x") ? "y" : "x"))).status, 410);
  assert.equal((await currentEvent())?.meetingStatus, "REMINDER_SENT");
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await confirm(token);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { confirmed: true, startsAt: slot.toISOString() });
  }
  const after = await prisma.user.findUniqueOrThrow({ where: { id: timeoutId } });
  assert.equal(after.confirmationCallAt, null);
  assert.equal(after.pipelineNotes?.split("confirmada por correo.").length, 2);
  assert.equal(after.pipelineStatus, before.pipelineStatus);
  assert.deepEqual(after.nextCallAt, slot);
  assert.deepEqual(after.reminderAt, before.reminderAt);
  const confirmedEvents = (await calendarWithHistory()).filter(e => e.clientId === timeoutId);
  const attended = confirmedEvents.find(e => e.zoomBookingId === scheduledNow.meeting.id);
  assert.equal(attended?.meetingStatus, "CONFIRMED");
  assert.ok(attended.clientConfirmedAt);
  assert.ok(confirmedEvents.filter(e => e.meetingStatus === "CANCELED").every(e => !e.clientConfirmedAt));
  const moved = new Date(+slot - 60000);
  await read(await call(PATCH, timeoutId, "PATCH", {
    action: "reschedule", meetingId: scheduledNow.meeting.id, expectedStart: slot.toISOString(), startsAt: moved.toISOString(),
  }));
  const stale = await confirm(token);
  assert.equal(stale.status, 410);
  assert.deepEqual(await stale.json(), { confirmed: false });
  const rescheduled = await currentEvent();
  assert.equal(rescheduled?.startsAt, moved.toISOString());
  assert.ok(!rescheduled.clientConfirmedAt && rescheduled.meetingStatus !== "REMINDER_SENT");
  assert.equal((await sendDueZoomReminders()).sent, 1);
  assert.equal((await currentEvent())?.meetingStatus, "REMINDER_SENT");
  const newToken = getToken();
  await read(await call(PATCH, timeoutId, "PATCH", { ...manual, meetingId: scheduledNow.meeting.id,
    expectedStart: moved.toISOString() }));
  assert.equal((await currentEvent())?.meetingStatus, "CONFIRMED");
  assert.ok((await currentEvent())?.manualConfirmedAt && !(await currentEvent())?.clientConfirmedAt);
  assert.notEqual(newToken, token);
  await read(await call(DELETE, timeoutId, "DELETE", {
    meetingId: scheduledNow.meeting.id, expectedStart: moved.toISOString(),
  }));
  assert.equal((await confirm(newToken)).status, 410);
  assert.equal(await currentEvent(), undefined);
  assert.equal((await calendarWithHistory()).find(e => e.id === "zoom:" + scheduledNow.meeting.id)?.meetingStatus, "CANCELED");
  assert.equal((await sendDueZoomReminders()).sent, 0);
  const emailCount = emails.length;
  for (const status of ["NO_SHOW", "COMPLETED"]) {
    const id = "qa-manual-" + status;
    const joinUrl = "https://zoom.us/j/" + status;
    const client = await prisma.user.create({ data: {
      id, fullName: id, email: id + "@example.invalid", assignedExecutiveId: executive.id,
      nextCallAt: past, preferredContactMethod: "ZOOM", zoomJoinUrl: joinUrl, reminderAt: reminder,
    } });
    const booking = await prisma.zoomMeeting.create({ data: {
      clientId: id, team: "EQUIPO_1", accountId: "qa-account-EQUIPO_1", hostUser: "qa",
      startsAt: past, endsAt: new Date(+past + 1800000), meetingId: id, joinUrl, status: "SCHEDULED",
    } });
    const payload = { ...manual, meetingId: booking.id, expectedStart: past.toISOString(), status };
    const result = await read<{ client: UserRecord }>(await call(PATCH, id, "PATCH", payload, outsiderCookie));
    checkKpis([result.client], 0);
    assert.equal(result.client.nextCallAt, null);
    const saved = await prisma.user.findUniqueOrThrow({ where: { id } });
    assert.equal(saved.zoomJoinUrl, null);
    assert.equal(saved.pipelineStatus, client.pipelineStatus);
    assert.deepEqual(saved.reminderAt, reminder);
    assert.ok(saved.pipelineNotes?.includes(executive.fullName));
    const archived = (await calendarWithHistory(executive.id)).find(e => e.id === "zoom:" + booking.id);
    assert.equal(archived?.meetingStatus, status);
    assert.ok(!archived.zoomBookingId && !archived.zoomJoinUrl);
    await read(await call(PATCH, id, "PATCH", payload), 409);
  }
  assert.equal(emails.length, emailCount);
  console.log("OK estados manuales, permisos, historial, avisos y KPI.");
  console.log("OK recordatorio a 20 minutos, simulación, reintento, concurrencia, correo corporativo, WhatsApp, confirmación, cambio y cancelación.");
  console.log("OK Zoom directo: autor, aviso por correo y edición concurrente, 3 cuentas simultáneas, permisos, agenda, conflictos, edición, consulta, cancelación, reunión realizada, recuperación y derivación.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(async () => {
  globalThis.fetch = realFetch;
  await prisma.$disconnect();
});
