import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { GET } from "@/app/api/admin/meetings/export/route";
import { STAFF_SESSION_COOKIE, type AuthRealm } from "@/lib/auth/constants";
import { createSessionToken } from "@/lib/auth/jwt";
import { resolveDatabaseTargets } from "@/lib/db/resolve-database-env.mjs";
import { prisma } from "@/lib/prisma";
import { meetingDayStart } from "@/lib/zoom/schedule";

async function test() {
  const target = resolveDatabaseTargets();
  assert.equal(target.useProd, false);
  assert.match(new URL(target.pooled).searchParams.get("schema") ?? "", /^qa_zoom_[a-z0-9]+$/);
  process.env.AUTH_SECRET = randomBytes(32).toString("hex");
  const admin = await prisma.staffAccount.create({ data: {
    role: "ADMIN", email: "admin@example.invalid", passwordHash: "fixture", fullName: "Adm",
  } });
  const executive = await prisma.staffAccount.create({ data: {
    role: "EXECUTIVE", email: "exec@example.invalid", passwordHash: "fixture", fullName: "Ejecutiva QA",
    executiveKind: "ISAPRES_PREMIUM", onboardingCompleted: true, subscriptionStatus: "ACTIVE",
    subscriptionExpiresAt: new Date(Date.now() + 86400000),
  } });
  async function exportDay(realm: AuthRealm | null, date = "2026-12-17") {
    const user = realm === "admin" ? admin : executive;
    const token = realm && await createSessionToken({ accountId: user.id, realm, email: user.email });
    return GET(new Request("http://localhost/api/admin/meetings/export?date=" + date, {
      headers: token ? { Cookie: STAFF_SESSION_COOKIE + "=" + token } : {},
    }));
  }

  const start = new Date("2026-12-17T03:00:00Z");
  const last = new Date("2026-12-18T02:59:59Z");
  const slot = new Date("2026-12-17T18:00:00Z");
  assert.deepEqual(meetingDayStart("2026-12-17"), start);
  assert.equal(+meetingDayStart("2026-09-07") - +meetingDayStart("2026-09-06"), 23 * 3600000);
  await prisma.user.createMany({ data: [
    { id: "wa", fullName: "=1+1", nextCallAt: start, preferredContactMethod: "WHATSAPP", reminderAt: slot,
      confirmationCallAt: slot, email: "a@example.invalid", assignedExecutiveId: executive.id },
    { id: "zoom", fullName: "Zoom QA", nextCallAt: last, preferredContactMethod: "ZOOM",
      email: "b@example.invalid", assignedExecutiveId: admin.id, zoomJoinUrl: "https://zoom.us/j/private" },
    { id: "early", fullName: "Ayer", nextCallAt: new Date(+start - 1), preferredContactMethod: "ZOOM", email: "c@example.invalid" },
    { id: "late", fullName: "Mañana", nextCallAt: new Date(+last + 1000), preferredContactMethod: "WHATSAPP", email: "d@example.invalid" },
    { id: "task", fullName: "Solo llamada", nextCallAt: slot, reminderAt: start, email: "e@example.invalid" },
  ] });
  await prisma.isapre.create({ data: { id: "qa", name: "Isapre QA" } });
  await prisma.plan.createMany({ data: ["A", "B"].map(uniqueCode => ({
    uniqueCode, planName: "Plan " + uniqueCode, isapreId: "qa", basePriceUf: 1,
  })) });
  await prisma.user.update({ where: { id: "zoom" }, data: { advisedPlanCode: "A" } });
  await prisma.quote.createMany({ data: ["zoom", "wa"].map(userId => ({
    userId, planCode: "B", fullName: userId, email: userId + "@example.invalid", phone: "123",
  })) });
  await prisma.zoomMeeting.createMany({ data: (["SCHEDULED", "CANCELED", "COMPLETED", "NO_SHOW", "FAILED", "CREATING"] as const)
    .map((status, index) => {
      const startsAt = index ? new Date(+slot + index * 60000) : last;
      return {
        clientId: "zoom", team: "EQUIPO_2", accountId: "qa", hostUser: "qa",
        status, startsAt, endsAt: new Date(+startsAt + 1800000), scheduledByName: "Agendó QA",
        manualConfirmedAt: start, joinUrl: "https://zoom.us/j/private",
      };
    }) });
  await prisma.calendlyBooking.create({ data: {
    userId: "zoom", calendlyTeam: "EQUIPO_1", startAt: slot, eventUuid: "q", inviteeUuid: "q", status: "CANCELED",
  } });
  for (const role of [null, "executive"] as const) {
    const denied = await exportDay(role);
    assert.equal(denied.status, 401);
    assert.equal(denied.headers.get("content-disposition"), null);
  }
  for (const bad of ["", "2026-02-30", "2026-12-17&date=2026-12-18", "2026-12-17T12:00"]) {
    assert.equal((await exportDay("admin", bad)).status, 400);
  }
  assert.equal((await exportDay("admin", "2026-12-19")).status, 204);
  const response = await exportDay("admin");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control")!, /no-store/);
  assert.equal(response.headers.get("content-type"), "application/pdf");
  assert.equal(response.headers.get("content-disposition"), 'attachment; filename="reuniones-2026-12-17.pdf"');
  const pdf = await PDFDocument.load(await response.arrayBuffer());
  assert.equal(pdf.getPageCount(), 1);

  // Read the WinAnsi text emitted by pdf-lib, excluding the embedded logo.
  const labels: string[] = [];
  for (const [, stream] of pdf.context.enumerateIndirectObjects()) {
    if (!(stream instanceof PDFRawStream) || stream.dict.get(PDFName.of("Subtype"))) continue;
    const content = Buffer.from(decodePDFRawStream(stream).decode()).toString("latin1");
    for (const match of content.matchAll(/<([\dA-Fa-f]+)> Tj/g)) {
      labels.push(Buffer.from(match[1], "hex").toString("latin1"));
    }
  }
  assert.deepEqual(labels.filter(s => /^\d\d:\d\d$/.test(s)),
    ["00:00", "15:00", "15:01", "15:02", "15:03", "23:59"]);
  assert.deepEqual(labels.filter(s => /^(Cancelada|Realizada|No asistió|Confirmada manualmente)$/.test(s)),
    ["Cancelada", "Cancelada", "Realizada", "No asistió", "Confirmada manualmente"]);
  const first = labels.slice(labels.indexOf("00:00"), labels.indexOf("15:00"));
  for (const s of ["WhatsApp", "=1+1", executive.fullName, "Isapre QA · Plan B"]) assert.ok(first.includes(s), s);
  assert.equal(labels.filter(s => s === "Isapre QA · Plan A").length, 5);
  for (const s of ["Equipo 1", "Equipo 2", "Zoom QA", admin.fullName, "5 Zoom", "1 WhatsApp"]) {
    assert.ok(labels.includes(s), s);
  }
  assert.match(labels.join(" "), /Agendó QA/);
  assert.doesNotMatch(labels.join(" "), /private|example.invalid|Solo llamada|Ayer|Mañana/);

  await prisma.user.create({ data: {
    fullName: "María José ✅ " + "López ".repeat(12), nextCallAt: slot, preferredContactMethod: "WHATSAPP",
    email: "extra@example.invalid",
  } });
  const longer = await exportDay("admin");
  assert.equal((await PDFDocument.load(await longer.arrayBuffer())).getPageCount(), 2);
  console.log("OK PDF por día de Chile, canales, planes, historial, permisos, fechas límite y paginación.");
}
test().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
