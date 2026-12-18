import type { ExecutiveKind, Prisma, User, ZoomMeeting } from "@prisma/client";
import { sendZoomNotice } from "@/lib/email/send-zoom-reschedule";
import { prisma } from "@/lib/prisma";
import { ApiError } from "@/lib/api/api-error";
import { clientRecordInclude, mapDbClientRecord, type ClientRecordWithPlans } from "@/lib/api/user-store";
import { canUseZoomExecutiveWorkflow } from "@/lib/auth/staff-role";
import { CALENDLY_TEAM_LABELS } from "@/lib/calendly/labels";
import { appendPipelineNoteLine } from "@/lib/client-pipeline/note-stamp";
import { canEditClientDataAsExecutive, canViewClientAsExecutive, computeConfirmationCallAt } from "@/lib/client-pipeline/tracking";
import { createZoomApi, earlyJoinEnabled, type RemoteZoomMeeting, ZOOM_EARLY_JOIN_MS, ZoomApiError } from "./client";
import { meetingNotificationAddress } from "./notification-address";
import { endOfMeeting } from "./schedule";
import { getZoomAccount, type ZoomTeam } from "./config";
import type { ZoomMeetingRecord } from "@/types/zoom-meeting";

export type ZoomActor = {
  executiveAccountId: string;
  isAdmin: boolean;
  executiveKind?: ExecutiveKind | null;
  name: string;
};

type Db = Prisma.TransactionClient;

type Redirect = {
  targetId: string;
  apply: (db: Db, client: User, agenda: Prisma.UserUpdateInput) => Promise<ClientRecordWithPlans>;
};

const activeStatuses = ["CREATING", "SCHEDULED"] as const;
const localMeetingDate = new Intl.DateTimeFormat("es-CL", {
  timeZone: "America/Santiago", dateStyle: "medium", timeStyle: "short",
});

export function parseZoomStart(value: unknown) {
  const start = new Date(typeof value === "string" && /(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : "");
  if (!Number.isFinite(start.getTime()) || start.getTime() <= Date.now()) {
    throw new ApiError("Selecciona una fecha y hora futura para la reunión Zoom.", 400, "ZOOM_INVALID_START");
  }
  return start;
}

export async function readZoomClient(db: Db, id: string, actor: ZoomActor, mode: "read" | "write" | "redirect") {
  const client = await db.user.findFirst({ where: { id, role: "CLIENT" }, include: clientRecordInclude });
  if (!client) throw new ApiError("Cliente no encontrado.", 404, "CLIENT_NOT_FOUND");
  const canWrite = (actor.isAdmin || canUseZoomExecutiveWorkflow(actor.executiveKind) ||
    (mode === "redirect" && actor.executiveKind === "ISAPRES")) &&
    canEditClientDataAsExecutive(client, actor.executiveAccountId, actor.isAdmin, actor.executiveKind);
  if (mode === "read" ? !canViewClientAsExecutive(client, actor.executiveAccountId, actor.isAdmin) : !canWrite) {
    throw new ApiError("No tienes permiso para gestionar Zoom en esta ficha.", 403, "FORBIDDEN");
  }
  return client;
}

export function findActiveZoomMeeting(db: Db, clientId: string) {
  return db.zoomMeeting.findFirst({
    where: { clientId, status: { in: [...activeStatuses] } },
    orderBy: { createdAt: "desc" },
  });
}

export async function legacyZoomPending(db: Db, client: Pick<User, "id" | "nextCallAt" | "zoomJoinUrl" | "calendlyTeam">) {
  if (!client.nextCallAt || client.nextCallAt.getTime() <= Date.now()) return false;
  if (client.zoomJoinUrl) return true;
  if (!client.calendlyTeam) return false;
  return Boolean(await db.calendlyBooking.findFirst({
    where: { userId: client.id, startAt: client.nextCallAt, status: "SCHEDULED" },
    select: { id: true },
  }));
}

export function publicZoomMeeting(meeting: ZoomMeeting | null): ZoomMeetingRecord | null {
  if (!meeting) return null;
  return {
    id: meeting.id,
    team: meeting.team,
    startsAt: meeting.startsAt.toISOString(),
    endsAt: meeting.endsAt.toISOString(),
    status: meeting.status,
    joinUrl: meeting.joinUrl,
    pendingRedirect: meeting.status === "CREATING" && Boolean(meeting.redirectTargetId),
  };
}

export async function lockZoom(db: Db, key: string) {
  const [row] = await db.$queryRaw<{ locked: boolean }[]>`
    SELECT pg_try_advisory_xact_lock(150672878, hashtext(${key})) AS locked
  `;
  if (!row?.locked) throw new ApiError("Ya hay una gestión de Zoom en curso. Actualiza e inténtalo de nuevo.", 409, "ZOOM_BUSY");
}

// Both the preview and the final check under the team lock use half-open intervals.
export async function busyZoomTeams(db: Db, startsAt: Date, excludeId?: string, team?: ZoomTeam) {
  const rows = await db.zoomMeeting.findMany({
    where: {
      team, startsAt: { lt: endOfMeeting(startsAt) }, endsAt: { gt: startsAt },
      status: { in: [...activeStatuses] }, id: excludeId ? { not: excludeId } : undefined,
    },
    select: { team: true },
    distinct: ["team"],
  });
  return rows.map((row) => row.team);
}

async function assertAvailable(db: Db, team: ZoomTeam, startsAt: Date, excludeId?: string) {
  if ((await busyZoomTeams(db, startsAt, excludeId, team)).length) {
    throw new ApiError(`${CALENDLY_TEAM_LABELS[team]} ya tiene una reunión en ese horario.`, 409, "ZOOM_SLOT_TAKEN");
  }
}

export function apiForMeeting(meeting: ZoomMeeting) {
  const account = getZoomAccount(meeting.team);
  if (account.accountId !== meeting.accountId || account.hostUser.toLowerCase() !== meeting.hostUser.toLowerCase()) {
    throw new ApiError("La reunión pertenece a otra conexión de Zoom. Revisa la cuenta original del equipo.", 409, "ZOOM_ACCOUNT_CHANGED");
  }
  return createZoomApi(account);
}

function meetingAgenda(client: User, meeting: ZoomMeeting, remote: RemoteZoomMeeting, actor: ZoomActor, note?: string): Prisma.UserUpdateInput {
  const action = meeting.status === "CREATING" ? "agendada" : "actualizada";
  const confirmationCallAt = (client.confirmationCallAt || ((meeting.clientConfirmedAt || meeting.manualConfirmedAt) && meeting.redirectTargetId)) &&
    client.nextCallAt?.getTime() !== remote.startsAt.getTime()
    ? computeConfirmationCallAt(remote.startsAt)
    : undefined;
  return {
    nextCallAt: remote.startsAt,
    confirmationCallAt,
    preferredContactMethod: "ZOOM",
    calendlyTeam: null,
    zoomJoinUrl: remote.joinUrl,
    lastCallOutcome: `Reunión Zoom ${action}`,
    pipelineNotes: appendPipelineNoteLine(
      client.pipelineNotes,
      `Reunión Zoom ${action} para ${localMeetingDate.format(remote.startsAt)} · ${CALENDLY_TEAM_LABELS[meeting.team]}.${note ? ` ${note}` : ""}`,
      actor.name,
    ),
  };
}

function assertCanSchedule(client: User) {
  if (client.pipelineStatus === "PAUSADO" || client.pipelineStatus === "PERDIDO" || client.pipelineStatus === "RECEPCIONADO") {
    throw new ApiError("El estado actual del cliente no permite agendar una reunión.", 409, "ZOOM_CLIENT_NOT_ACTIVE");
  }
}

// Only enroll bookings created or rescheduled here, never other meetings on the shared host.
export const ZOOM_ACCESS_PREFIX = process.env.VERCEL_ENV === "production" ? "zoom:access:" : "zoom:dev-access:";
async function scheduleZoomAccess(db: Db, meeting: ZoomMeeting) {
  if (!earlyJoinEnabled()) return;
  const key = ZOOM_ACCESS_PREFIX + meeting.id;
  const value = new Date(+meeting.startsAt - ZOOM_EARLY_JOIN_MS).toISOString();
  await db.appMeta.upsert({ where: { key }, create: { key, value }, update: { value } });
}

async function finishCreation(meeting: ZoomMeeting, remote: RemoteZoomMeeting, actor: ZoomActor, options: { redirect?: Redirect; note?: string }) {
  const result = await prisma.$transaction(async (db) => {
    await lockZoom(db, `client:${meeting.clientId}`);
    const client = await readZoomClient(db, meeting.clientId, actor, options.redirect ? "redirect" : "write");
    const current = await db.zoomMeeting.findUniqueOrThrow({ where: { id: meeting.id } });
    if (current.status === "SCHEDULED") return { meeting: publicZoomMeeting(current), client: mapDbClientRecord(client), redirected: false, newlyCreated: false };
    if (current.status !== "CREATING") throw new ApiError("La reserva Zoom ya cambió. Actualiza la ficha.", 409, "ZOOM_CHANGED");
    assertCanSchedule(client);
    const agenda = meetingAgenda(client, current, remote, actor, options.note);
    const updatedClient = options.redirect
      ? await options.redirect.apply(db, client, agenda)
      : await db.user.update({
          where: { id: client.id, updatedAt: client.updatedAt },
          data: { ...agenda, pipelineStatus: "EN_SEGUIMIENTO", pendingSince: null },
          include: clientRecordInclude,
        });
    const updatedMeeting = await db.zoomMeeting.update({
      where: { id: current.id },
      data: {
        status: "SCHEDULED", meetingId: remote.id, joinUrl: remote.joinUrl,
        startsAt: remote.startsAt, endsAt: remote.endsAt,
      },
    });
    await scheduleZoomAccess(db, updatedMeeting);
    return { meeting: publicZoomMeeting(updatedMeeting), client: mapDbClientRecord(updatedClient), redirected: Boolean(options.redirect), newlyCreated: true };
  });
  const emailStatus = result.newlyCreated
    ? await sendZoomNotice({
        kind: "invite", revision: `zoom-invite-${meeting.id}`, to: result.client.email ?? "",
        after: remote.startsAt, joinUrl: remote.joinUrl,
        executive: (options.redirect && result.client.assignedExecutiveName) || meeting.scheduledByName || actor.name,
      })
    : "skipped" as const;
  return { meeting: result.meeting, client: result.client, redirected: result.redirected, emailStatus };
}

// A lost POST response may still be followed by a successful creation at Zoom.
export const RECOVERY_GRACE_MS = 10 * 60_000;

export async function lookupPendingZoom(meeting: ZoomMeeting) {
  const api = apiForMeeting(meeting);
  const remote = meeting.meetingId
    ? await api.read(meeting.meetingId).catch((error) => {
        if (error instanceof ZoomApiError && error.meetingMissing) return null;
        throw error;
      })
    : await api.findByReference(meeting.id);
  if (remote) return remote;
  if (+meeting.updatedAt <= Date.now() - RECOVERY_GRACE_MS) {
    const released = await prisma.zoomMeeting.updateMany({
      where: { id: meeting.id, status: "CREATING", updatedAt: meeting.updatedAt },
      data: { status: "FAILED" },
    });
    if (released.count) return null;
  }
  throw new ApiError("Zoom aún no confirma la reunión. Vuelve a consultar en unos minutos.", 409, "ZOOM_UNCONFIRMED");
}

export async function scheduleDirectZoomMeeting(input: {
  clientId: string; team: ZoomTeam; startsAt: Date; actor: ZoomActor; note?: string; redirect?: Redirect; recoveryId?: string;
}) {
  const account = getZoomAccount(input.team);
  const api = createZoomApi(account);
  const reservation = await prisma.$transaction(async (db) => {
    await lockZoom(db, `client:${input.clientId}`);
    await lockZoom(db, `team:${input.team}`);
    const client = await readZoomClient(db, input.clientId, input.actor, input.redirect ? "redirect" : "write");
    const current = await findActiveZoomMeeting(db, client.id);
    if (input.recoveryId && (current?.id !== input.recoveryId || current.status !== "CREATING")) {
      throw new ApiError("La reserva ya cambió.", 409, "ZOOM_CHANGED");
    }
    if (current) {
      const canReuseForRedirect = input.redirect && current.status === "SCHEDULED" &&
        client.zoomJoinUrl === current.joinUrl && client.nextCallAt?.getTime() === current.startsAt.getTime();
      if (current.team !== input.team || current.startsAt.getTime() !== input.startsAt.getTime() ||
        (!canReuseForRedirect && current.redirectTargetId !== (input.redirect?.targetId ?? null))) {
        throw new ApiError("El cliente ya tiene una reunión Zoom o una reserva pendiente. Abre la reunión registrada.", 409, "ZOOM_ALREADY_EXISTS");
      }
      apiForMeeting(current);
      if (canReuseForRedirect && input.redirect && (client.assignedExecutiveId !== input.redirect.targetId ||
        current.redirectTargetId !== input.redirect.targetId)) {
        assertCanSchedule(client);
        const updatedClient = await input.redirect.apply(db, client, {});
        const updatedMeeting = await db.zoomMeeting.update({ where: { id: current.id }, data: { redirectTargetId: input.redirect.targetId } });
        return { meeting: updatedMeeting, client: updatedClient, created: false, redirected: true };
      }
      return { meeting: current, client, created: false };
    }
    assertCanSchedule(client);
    if (await legacyZoomPending(db, client)) {
      throw new ApiError("La ficha tiene una reserva anterior vigente. Gestiona primero esa reserva desde Calendly.", 409, "ZOOM_LEGACY_BOOKING");
    }
    const endsAt = endOfMeeting(input.startsAt);
    await assertAvailable(db, input.team, input.startsAt);
    const meeting = await db.zoomMeeting.create({ data: {
      scheduledById: input.actor.executiveAccountId, scheduledByName: input.actor.name,
      clientId: client.id, team: input.team, accountId: account.accountId, hostUser: account.hostUser,
      startsAt: input.startsAt, endsAt, redirectTargetId: input.redirect?.targetId,
    } });
    return { meeting, client, created: true };
  });

  const { meeting } = reservation;
  if (meeting.status === "SCHEDULED") {
    return { meeting: publicZoomMeeting(meeting), client: mapDbClientRecord(reservation.client), redirected: Boolean(reservation.redirected), emailStatus: "skipped" as const };
  }
  let remote: RemoteZoomMeeting | null;
  if (reservation.created) {
    let creationSent = false;
    try {
      await api.authenticate();
      creationSent = true;
      remote = await api.create(meeting.id, input.startsAt);
      await prisma.zoomMeeting.updateMany({
        where: { id: meeting.id, status: "CREATING" },
        data: { meetingId: remote.id, joinUrl: remote.joinUrl },
      });
    } catch (error) {
      if (!creationSent || (error instanceof ZoomApiError && !error.mayHaveCreatedMeeting)) {
        await prisma.zoomMeeting.updateMany({ where: { id: meeting.id, status: "CREATING" }, data: { status: "FAILED" } });
      }
      throw error;
    }
  } else {
    remote = await lookupPendingZoom(meeting);
  }
  if (!remote) {
    throw new ApiError("Zoom no encontró la reserva. Actualiza la ficha para volver a agendar.", 409, "ZOOM_UNCONFIRMED");
  }
  return finishCreation(meeting, remote, input.actor, input);
}

// Attendance is recorded in the CRM. Only cancellation changes the booking in Zoom.
export async function recordZoomAttendance(input: {
  clientId: string; meetingId: string; expectedStart: string; actor: ZoomActor;
  status: "CONFIRMED" | "COMPLETED" | "NO_SHOW";
}) {
  return prisma.$transaction(async db => {
    await lockZoom(db, `client:${input.clientId}`);
    const client = await readZoomClient(db, input.clientId, input.actor, "write");
    const meeting = await findActiveZoomMeeting(db, client.id);
    if (!meeting || meeting.id !== input.meetingId || meeting.status !== "SCHEDULED" ||
        meeting.startsAt.toISOString() !== input.expectedStart || !meeting.joinUrl ||
        client.zoomJoinUrl !== meeting.joinUrl || client.nextCallAt?.getTime() !== +meeting.startsAt) {
      throw new ApiError("La reunión cambió. Actualiza el calendario antes de continuar.", 409, "ZOOM_CHANGED");
    }
    const now = new Date();
    const confirming = input.status === "CONFIRMED";
    if (confirming && (meeting.clientConfirmedAt || meeting.manualConfirmedAt || meeting.endsAt <= now)) {
      throw new ApiError("La asistencia ya se confirmó o terminó el horario de la reunión.", 409, "ZOOM_CHANGED");
    }
    if (!confirming && meeting.endsAt > now) {
      throw new ApiError("Espera a que termine el horario de la reunión para registrar el resultado.", 409, "ZOOM_NOT_FINISHED");
    }
    const outcome = {
      CONFIRMED: "Asistencia a Zoom confirmada manualmente",
      COMPLETED: "Reunión Zoom realizada",
      NO_SHOW: "El cliente no asistió a la reunión Zoom",
    }[input.status];
    const updated = await db.zoomMeeting.update({
      where: { id: meeting.id, updatedAt: meeting.updatedAt },
      data: input.status === "CONFIRMED" ? { manualConfirmedAt: now } : { status: input.status },
    });
    const saved = await db.user.update({
      where: { id: client.id, updatedAt: client.updatedAt },
      data: {
        confirmationCallAt: null,
        ...(!confirming && { nextCallAt: null, zoomJoinUrl: null }),
        lastCallOutcome: outcome,
        pipelineNotes: appendPipelineNoteLine(client.pipelineNotes,
          `${outcome} · ${localMeetingDate.format(meeting.startsAt)} · ${CALENDLY_TEAM_LABELS[meeting.team]}.`, input.actor.name),
      },
      include: clientRecordInclude,
    });
    return { meeting: confirming ? publicZoomMeeting(updated) : null, client: mapDbClientRecord(saved) };
  });
}

export async function changeDirectZoomMeeting(input: {
  clientId: string; meetingId: string; actor: ZoomActor; startsAt?: Date; cancel?: boolean; note?: string;
  expectedStart?: string;
  notifyClient?: boolean;
  expectedEmail?: string;
}) {
  return prisma.$transaction(async (db) => {
    await lockZoom(db, `client:${input.clientId}`);
    const client = await readZoomClient(db, input.clientId, input.actor, "write");
    const meeting = await db.zoomMeeting.findFirst({ where: { id: input.meetingId, clientId: client.id } });
    if (!meeting) throw new ApiError("Reunión Zoom no encontrada.", 404, "ZOOM_NOT_FOUND");
    if (meeting.status === "CANCELED" && input.cancel) return { meeting: null, client: mapDbClientRecord(client) };
    if (meeting.status === "CREATING" && !input.startsAt && !input.cancel && !meeting.redirectTargetId) {
      return { pending: meeting } as const;
    }
    if (meeting.status !== "SCHEDULED" || !meeting.meetingId) {
      throw new ApiError("La reunión Zoom todavía no está confirmada o ya no está activa.", 409, "ZOOM_CHANGED");
    }
    await lockZoom(db, `team:${meeting.team}`);
    const api = apiForMeeting(meeting);
    const isProjected = client.zoomJoinUrl === meeting.joinUrl && client.nextCallAt?.getTime() === meeting.startsAt.getTime();
    let remote: RemoteZoomMeeting | null = null;
    let canceled = Boolean(input.cancel);

    if ((input.startsAt || input.cancel) && (meeting.startsAt.toISOString() !== input.expectedStart || !isProjected)) {
      throw new ApiError("La reunión cambió. Actualiza el calendario y revisa el horario antes de continuar.", 409, "ZOOM_CHANGED");
    }
    if (input.notifyClient && (!meetingNotificationAddress(client.email) ||
        client.email.trim() !== input.expectedEmail || (input.startsAt && +meeting.startsAt === +input.startsAt))) {
      throw new ApiError("Verifica el horario y el correo del cliente antes de enviar el aviso.", 409, "ZOOM_NOTIFICATION_CHANGED");
    }
    if (input.startsAt) {
      assertCanSchedule(client);
      if (!isProjected) throw new ApiError("La agenda de la ficha cambió. Revisa la reunión antes de editarla.", 409, "ZOOM_CHANGED");
      await assertAvailable(db, meeting.team, input.startsAt, meeting.id);
    }
    let missing = false;
    try {
      if (input.startsAt || input.cancel) {
        const current = await api.read(meeting.meetingId);
        if (+current.startsAt !== +meeting.startsAt || current.joinUrl !== meeting.joinUrl) {
          throw new ApiError("La reunión cambió en Zoom. Actualiza la ficha antes de continuar.", 409, "ZOOM_CHANGED");
        }
      }
      if (input.cancel) await api.cancel(meeting.meetingId);
      else {
        if (input.startsAt) await api.update(meeting.meetingId, input.startsAt);
        remote = await api.read(meeting.meetingId);
      }
    } catch (error) {
      if (!(error instanceof ZoomApiError) || !error.meetingMissing || input.startsAt) throw error;
      canceled = true;
      missing = true;
    }

    if (canceled) {
      await db.zoomMeeting.update({ where: { id: meeting.id }, data: { status: "CANCELED" } });
      if (earlyJoinEnabled()) await db.appMeta.deleteMany({ where: { key: ZOOM_ACCESS_PREFIX + meeting.id } });
      const updatedClient = await db.user.update({
        where: { id: client.id, updatedAt: client.updatedAt },
        data: {
          ...(isProjected ? { nextCallAt: null, confirmationCallAt: null, zoomJoinUrl: null } : {}),
          lastCallOutcome: "Reunión Zoom cancelada",
          pipelineNotes: appendPipelineNoteLine(client.pipelineNotes, "Reunión Zoom cancelada.", input.actor.name),
        },
        include: clientRecordInclude,
      });
      return {
        meeting: null, client: mapDbClientRecord(updatedClient),
        notification: input.cancel && input.notifyClient && !missing ? {
          kind: "cancel" as const, revision: `zoom-cancel-${meeting.id}`,
          to: updatedClient.email.trim(), before: meeting.startsAt,
        } : undefined,
      };
    }

    if (!remote) throw new ZoomApiError(502);
    if (input.startsAt && +remote.startsAt !== +input.startsAt) {
      throw new ApiError("Zoom aún no confirma el nuevo horario. Consulta la reunión antes de volver a editarla.", 409, "ZOOM_TIME_UNCONFIRMED");
    }
    const changed = remote.startsAt.getTime() !== meeting.startsAt.getTime() ||
      remote.endsAt.getTime() !== meeting.endsAt.getTime() || remote.joinUrl !== meeting.joinUrl;
    if (!changed && !input.note) return { meeting: publicZoomMeeting(meeting), client: mapDbClientRecord(client) };
    const updatedMeeting = await db.zoomMeeting.update({ where: { id: meeting.id }, data: {
      startsAt: remote.startsAt, endsAt: remote.endsAt, joinUrl: remote.joinUrl,
      ...(changed && {
        reminderVersion: { increment: 1 }, reminderSentAt: null, clientConfirmedAt: null, manualConfirmedAt: null,
      }),
    } });
    if (input.startsAt) await scheduleZoomAccess(db, updatedMeeting);
    const updatedClient = isProjected ? await db.user.update({
      where: { id: client.id, updatedAt: client.updatedAt },
      data: meetingAgenda(client, meeting, remote, input.actor, input.note),
      include: clientRecordInclude,
    }) : client;
    return {
      meeting: publicZoomMeeting(updatedMeeting), client: mapDbClientRecord(updatedClient),
      // Never send inside the database transaction or after a failed or unchanged update.
      notification: input.notifyClient && input.startsAt && +meeting.startsAt !== +updatedMeeting.startsAt
        ? { kind: "change" as const, to: updatedClient.email.trim(), before: meeting.startsAt, after: updatedMeeting.startsAt,
            joinUrl: remote.joinUrl, revision: `zoom-${meeting.id}-${+updatedMeeting.updatedAt}` }
        : undefined,
    };
  }, { timeout: 30_000 }).then(async (result) => {
    if (!("pending" in result) || !result.pending) {
      const emailStatus = result.notification ? await sendZoomNotice(result.notification) : "skipped" as const;
      return { meeting: result.meeting, client: result.client, emailStatus };
    }
    const remote = await lookupPendingZoom(result.pending);
    if (!remote) throw new ApiError("Zoom no encontró la reserva. Actualiza la ficha para volver a agendar.", 409, "ZOOM_RELEASED");
    return finishCreation(result.pending, remote, input.actor, {});
  });
}
