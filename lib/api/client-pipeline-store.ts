import { AUTOMATIC_CLIENT_ASSIGNMENT_ENABLED, MANUAL_ASSIGNMENT_MESSAGE } from "@/lib/client-pipeline/assignment-policy";
import { isPauseOnlyChange, validatePause } from "@/lib/client-pipeline/pause";
import { resolveAnnualityExpiry } from "@/lib/client-profile/annuality";
import { parseReceptionDate } from "@/lib/client-quotation/reception-date";
import { prisma } from "@/lib/prisma";
import { ApiError } from "@/lib/api/api-error";
import {
  clientRecordInclude,
  mapDbClientRecord,
  readClientOrThrow,
  type ClientRecordWithPlans,
} from "@/lib/api/user-store";
import {
  CLIENT_PIPELINE_STATUS_LABELS,
  CLIENT_PIPELINE_STATUS_OPTIONS,
  normalizeClientPipelineStatus,
  parseClientClosedRecord,
  premiumHandoffPipelineStatus,
} from "@/lib/client-pipeline/constants";
import { normalizeClientProfileInput } from "@/lib/client-profile/constants";
import {
  listEligibleExecutivesForAssignment,
  pickExecutiveRoundRobin,
} from "@/lib/api/lead-assignment";
import { queueExecutiveClientAssignmentEmail } from "@/lib/email/notify-executive-client-assignment";
import { isExecutiveSubscriptionAllowingAccess } from "@/lib/auth/subscription";
import {
  adminCanReceiveAssignmentsForKind,
  isClientAssignableExecutiveKind,
} from "@/lib/auth/staff-role";
import {
  canEditClientDataAsExecutive,
  canManageClientAsExecutive,
  canViewClientAsExecutive,
  computeConfirmationCallAt,
  CONFIRMATION_CALL_LEAD_MINUTES,
  isClientTrackedBy,
} from "@/lib/client-pipeline/tracking";
import type { StaffRealm } from "@/types/staff-account";
import type {
  ClientClosedRecord,
  PremiumRedirectTargetKind,
  RedirectClientFromPremiumInput,
  RedirectClientToPremiumInput,
  UpdateClientPipelineInput,
} from "@/types/client-pipeline";
import { CLIENT_CONTACT_METHOD_LABELS } from "@/types/client-pipeline";
import type { UserRecord } from "@/types/user";
import { sendpulseOriginLabel } from "@/lib/sendpulse/origin-label";
import { CLIENT_ORIGIN_OPTIONS, isClientOrigin } from "@/types/user";
import type { ExecutiveKind, Prisma, User } from "@prisma/client";
import { isDirectZoomEnabled } from "@/lib/zoom/config";
import { findActiveZoomMeeting, lockZoom, parseZoomStart, scheduleDirectZoomMeeting } from "@/lib/zoom/meeting-store";
import {
  appendPipelineNoteLine,
  canAccessInternalPipelineNotes,
} from "@/lib/client-pipeline/note-stamp";

function clientOriginLabel(origin: string, botPhone?: string | null): string {
  if (origin === "SENDPULSE") return sendpulseOriginLabel(botPhone);
  return (
    CLIENT_ORIGIN_OPTIONS.find((option) => option.value === origin)?.label ??
    origin
  );
}

async function resolveActorDisplayName(
  executiveAccountId: string,
  isAdmin: boolean,
): Promise<string> {
  const staff = await prisma.staffAccount.findUnique({
    where: { id: executiveAccountId },
    select: { fullName: true },
  });
  return staff?.fullName?.trim() || (isAdmin ? "Administrador" : "Ejecutivo");
}

function assertExecutiveAccess(
  user: ClientRecordWithPlans,
  executiveAccountId: string,
  isAdmin: boolean,
): void {
  if (!canManageClientAsExecutive(user, executiveAccountId, isAdmin)) {
    throw new ApiError(
      "No tienes permiso para gestionar este cliente.",
      403,
      "FORBIDDEN",
    );
  }
}

function assertCanEditClientData(
  user: ClientRecordWithPlans,
  actor: {
    executiveAccountId: string;
    isAdmin: boolean;
    executiveKind?: ExecutiveKind | null;
  },
): void {
  if (
    !canEditClientDataAsExecutive(
      user,
      actor.executiveAccountId,
      actor.isAdmin,
      actor.executiveKind,
    )
  ) {
    throw new ApiError(
      "No tienes permiso para editar los datos de este cliente.",
      403,
      "FORBIDDEN",
    );
  }
}

function assertExecutiveCanView(
  user: ClientRecordWithPlans,
  executiveAccountId: string,
  isAdmin: boolean,
  executiveKind?: ExecutiveKind | null,
): void {
  if (
    !canViewClientAsExecutive(
      user,
      executiveAccountId,
      isAdmin,
      executiveKind,
    )
  ) {
    throw new ApiError(
      "No tienes permiso para ver este cliente.",
      403,
      "FORBIDDEN",
    );
  }
}

function clearTrackingFields(): Prisma.UserUpdateInput {
  return {
    trackingExecutive: { disconnect: true },
    confirmationCallAt: null,
  };
}

function validateClosedRecord(
  record: ClientClosedRecord | null | undefined,
): ClientClosedRecord | null {
  if (!record) return null;
  if (!record.isapre.trim()) {
    throw new ApiError(
      "Indica la Isapre al marcar como recepcionado.",
      400,
      "INVALID_CLOSED_RECORD",
    );
  }
  if (!record.closedAt.trim()) {
    throw new ApiError(
      "Indica la fecha de recepcionado.",
      400,
      "INVALID_CLOSED_RECORD",
    );
  }
  try {
    parseReceptionDate(record.closedAt.trim());
  } catch (error) {
    throw new ApiError(error instanceof Error ? error.message : "Fecha de recepción inválida.", 400, "INVALID_CLOSED_RECORD");
  }
  return {
    isapre: record.isapre.trim(),
    planCode: record.planCode?.trim() || null,
    planName: record.planName?.trim() || null,
    closedAt: record.closedAt.trim(),
    finalPriceUf: record.finalPriceUf?.trim() || null,
    finalPriceClp: record.finalPriceClp?.trim() || null,
    isapreReference: record.isapreReference?.trim() || null,
    notes: record.notes?.trim() || null,
  };
}

function parseNextCallAt(value: string | null): Date | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) {
    throw new ApiError(
      "La fecha del próximo llamado no es válida.",
      400,
      "INVALID_NEXT_CALL_AT",
    );
  }
  return date;
}

export async function updateClientPipeline(
  userId: string,
  input: UpdateClientPipelineInput,
  actor: {
    executiveAccountId: string;
    isAdmin: boolean;
    executiveKind?: ExecutiveKind | null;
  },
): Promise<UserRecord> {
  const existing = await readClientOrThrow(userId);
  if (isPauseOnlyChange(input, existing.pipelineStatus)) {
    assertExecutiveCanView(existing, actor.executiveAccountId, actor.isAdmin, actor.executiveKind);
  } else {
    assertCanEditClientData(existing, actor);
  }
  if (existing.pipelineStatus === "PAUSADO" && input.pipelineStatus && input.pipelineStatus !== "PAUSADO" && !input.manualStatusChange) {
    throw new ApiError("Reactiva el cliente antes de cambiar su estado mediante una gestión.", 409, "CLIENT_PAUSED");
  }

  const canNotes = canAccessInternalPipelineNotes({
    isAdmin: actor.isAdmin,
    executiveKind: actor.executiveKind,
  });

  const data: Prisma.UserUpdateInput = {};

  const normalizedStatus = normalizeClientPipelineStatus(
    input.pipelineStatus as string | undefined,
  );

  if (input.pipelineStatus === "PAUSADO" && (existing.pipelineStatus !== "PAUSADO" || input.manualStatusChange || input.pauseUntilMonth !== undefined || input.pauseReason !== undefined)) {
    if (!input.manualStatusChange) throw new ApiError("La pausa debe ser confirmada manualmente.", 400, "MANUAL_PAUSE_REQUIRED");
    try {
      const pause = validatePause(input.pauseUntilMonth, input.pauseReason);
      data.pauseUntilMonth = pause.month;
      data.pauseReason = pause.reason;
      data.pausedAt = new Date();
      data.pausedById = actor.executiveAccountId;
    } catch (error) {
      throw new ApiError(error instanceof Error ? error.message : "Pausa inválida.", 400, "INVALID_PAUSE");
    }
  } else if (input.pauseUntilMonth !== undefined || input.pauseReason !== undefined) {
    throw new ApiError("Los datos de pausa requieren el estado En pausa.", 400, "INVALID_PAUSE");
  }
  if (normalizedStatus && normalizedStatus !== existing.pipelineStatus) {
    data.pendingSince = normalizedStatus === "PENDIENTE" ? new Date() : null;
  }
  if (input.manualStatusChange) {
    if (input.pipelineStatus === undefined) {
      throw new ApiError(
        "Indica el nuevo estatus.",
        400,
        "INVALID_STATUS",
      );
    }
    if (!normalizedStatus) {
      throw new ApiError("Estado de cliente inválido.", 400, "INVALID_STATUS");
    }
    const reason = input.statusChangeNote?.trim() || "";
    if (!reason) {
      throw new ApiError(
        "Indica el motivo del cambio manual de estatus.",
        400,
        "STATUS_CHANGE_NOTE_REQUIRED",
      );
    }
    const previousStatus = existing.pipelineStatus as
      | keyof typeof CLIENT_PIPELINE_STATUS_LABELS
      | null;
    const previousLabel = previousStatus
      ? CLIENT_PIPELINE_STATUS_LABELS[
          previousStatus as keyof typeof CLIENT_PIPELINE_STATUS_LABELS
        ] ?? previousStatus
      : "—";
    const nextLabel = CLIENT_PIPELINE_STATUS_LABELS[normalizedStatus];
    if (normalizedStatus !== existing.pipelineStatus || normalizedStatus === "PAUSADO") {
      data.pipelineStatus = normalizedStatus;
      const actorName = await resolveActorDisplayName(
        actor.executiveAccountId,
        actor.isAdmin,
      );
      const noteBody = `Estatus cambiado manualmente de "${previousLabel}" a "${nextLabel}". Motivo: ${reason}${normalizedStatus === "PAUSADO" ? `. Retomar: ${data.pauseUntilMonth}. Motivo de pausa: ${data.pauseReason}` : ""}`;
      const notesBase =
        input.pipelineNotes !== undefined
          ? input.pipelineNotes
          : existing.pipelineNotes;
      data.pipelineNotes = appendPipelineNoteLine(
        notesBase,
        noteBody,
        actorName,
      );
      if (input.lastCallOutcome === undefined) {
        data.lastCallOutcome = `Estatus → ${nextLabel}`;
      }
    }
  } else if (input.pipelineStatus !== undefined) {
    if (!normalizedStatus) {
      throw new ApiError("Estado de cliente inválido.", 400, "INVALID_STATUS");
    }
    data.pipelineStatus = normalizedStatus;
  }

  if (input.checklist !== undefined) {
    data.pipelineChecklist = {
      items: input.checklist.items,
      updatedAt: new Date().toISOString(),
    } as unknown as Prisma.InputJsonValue;
  }

  if (input.pipelineNotes !== undefined) {
    if (!canNotes) {
      throw new ApiError(
        "No tienes permiso para ver o editar notas internas.",
        403,
        "FORBIDDEN",
      );
    }
    if (!input.manualStatusChange) data.pipelineNotes = input.pipelineNotes?.trim() || null;
  }

  if (input.nextCallAt !== undefined) {
    data.nextCallAt = parseNextCallAt(input.nextCallAt);
  }

  if (input.reminderAt !== undefined) {
    data.reminderAt = parseNextCallAt(input.reminderAt);
  }

  if (input.reminderNote !== undefined) {
    data.reminderNote = input.reminderNote?.trim() || null;
  }

  if (input.lastCallOutcome !== undefined) {
    data.lastCallOutcome = input.lastCallOutcome?.trim() || null;
  }

  if (input.preferredContactMethod !== undefined) {
    if (
      input.preferredContactMethod !== null &&
      input.preferredContactMethod !== "ZOOM" &&
      input.preferredContactMethod !== "WHATSAPP"
    ) {
      throw new ApiError(
        "Método de contacto inválido.",
        400,
        "INVALID_CONTACT_METHOD",
      );
    }
    data.preferredContactMethod = input.preferredContactMethod;
  }

  if (input.clientOrigin !== undefined) {
    if (input.clientOrigin === "SENDPULSE") {
      throw new ApiError(
        "Ese origen lo asigna el chatbot.",
        400,
        "INVALID_ORIGIN",
      );
    }
    if (!isClientOrigin(input.clientOrigin)) {
      throw new ApiError("Origen de cliente inválido.", 400, "INVALID_ORIGIN");
    }
    const previousOrigin = existing.clientOrigin;
    if (input.clientOrigin !== previousOrigin) {
      data.clientOrigin = input.clientOrigin;
      const actorName = await resolveActorDisplayName(
        actor.executiveAccountId,
        actor.isAdmin,
      );
      const noteBody = `Origen cambiado de "${clientOriginLabel(previousOrigin, existing.sendpulseBotPhone)}" a "${clientOriginLabel(input.clientOrigin)}".`;
      const notesBase =
        input.pipelineNotes !== undefined
          ? input.pipelineNotes
          : existing.pipelineNotes;
      data.pipelineNotes = appendPipelineNoteLine(
        notesBase,
        noteBody,
        actorName,
      );
    }
  }

  if (input.clientProfile !== undefined) {
    try {
      const normalized = normalizeClientProfileInput({
        ...input.clientProfile,
        anualidadExpiresMonth: input.clientProfile.anualidadExpiresMonth ?? (
          input.clientProfile.anualidad && (existing.clientProfile as { anualidad?: boolean } | null)?.anualidad
            ? resolveAnnualityExpiry(existing.clientProfile as { anualidad?: boolean; anualidadExpiresMonth?: string }, existing.createdAt)
            : undefined
        ),
      }, {
        requireTitularRut: false,
      });
      if (normalized.email !== existing.email) {
        const emailTaken = await prisma.user.findUnique({
          where: { email: normalized.email },
          select: { id: true },
        });
        if (emailTaken && emailTaken.id !== userId) {
          throw new ApiError(
            "Ya existe otro cliente con ese correo electrónico.",
            409,
            "EMAIL_EXISTS",
          );
        }
        data.email = normalized.email;
      }
      data.fullName = normalized.fullName;
      data.phone = normalized.phone;
      data.rut = normalized.rut;
      data.clientProfile = normalized.profile as unknown as Prisma.InputJsonValue;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(
        error instanceof Error ? error.message : "Perfil inválido.",
        400,
        "INVALID_PROFILE",
      );
    }
  }

  if (input.closedRecord !== undefined) {
    data.pipelineClosedRecord = validateClosedRecord(
      input.closedRecord,
    ) as unknown as Prisma.InputJsonValue;
  }

  const nextStatus = normalizedStatus ?? existing.pipelineStatus;
  if (nextStatus === "RECEPCIONADO") {
    const closed =
      input.closedRecord !== undefined
        ? validateClosedRecord(input.closedRecord)
        : parseClientClosedRecord(existing.pipelineClosedRecord);
    if (!closed) {
      throw new ApiError(
        "Completa el registro de recepcionado antes de marcar como Recepcionado.",
        400,
        "INVALID_CLOSED_RECORD",
      );
    }
    data.pipelineClosedRecord = closed as unknown as Prisma.InputJsonValue;
  }

  if (nextStatus === "RECEPCIONADO" || nextStatus === "PERDIDO") {
    Object.assign(data, clearTrackingFields());
  }

  try {
    const save = (db: Prisma.TransactionClient) => db.user.update({
      where: { id: userId, updatedAt: existing.updatedAt },
      data,
      include: clientRecordInclude,
    });
    const changesAgenda = input.nextCallAt !== undefined &&
      parseNextCallAt(input.nextCallAt)?.getTime() !== existing.nextCallAt?.getTime();
    const changesChannel = input.preferredContactMethod !== undefined &&
      input.preferredContactMethod !== existing.preferredContactMethod;
    const closing = nextStatus === "PAUSADO" || nextStatus === "PERDIDO" || nextStatus === "RECEPCIONADO";
    const user = isDirectZoomEnabled() && (closing || changesAgenda || changesChannel || input.completeZoomMeeting)
      ? await prisma.$transaction(async (db) => {
          await lockZoom(db, `client:${userId}`);
          const meeting = await findActiveZoomMeeting(db, userId);
          if (input.completeZoomMeeting && input.expectedMeetingStart && input.expectedMeetingStart !== existing.nextCallAt?.toISOString()) {
            throw new ApiError("La cita ya cambió. Actualiza la ficha.", 409, "ZOOM_CHANGED");
          }
          if (meeting) {
            if (closing && !input.completeZoomMeeting) {
              throw new ApiError("Hay una reserva Zoom activa. Cancélala o regístrala como realizada si ya terminó antes de cambiar el estado.", 409, "ZOOM_ACTIVE");
            }
            if (meeting.status !== "SCHEDULED" || !input.completeZoomMeeting || input.nextCallAt !== null || changesChannel) {
              throw new ApiError("Gestiona el horario o la cancelación desde la reunión Zoom de la ficha.", 409, "ZOOM_MANAGED_MEETING");
            }
            if (input.expectedMeetingStart !== meeting.startsAt.toISOString() ||
                existing.nextCallAt?.getTime() !== +meeting.startsAt || existing.zoomJoinUrl !== meeting.joinUrl) {
              throw new ApiError("La reunión cambió. Actualiza la ficha antes de finalizarla.", 409, "ZOOM_CHANGED");
            }
            if (+meeting.endsAt > Date.now()) {
              throw new ApiError("Solo puedes marcar la reunión como realizada cuando termine su horario.", 409, "ZOOM_NOT_FINISHED");
            }
            await db.zoomMeeting.update({ where: { id: meeting.id }, data: { status: "COMPLETED" } });
            data.confirmationCallAt = null;
            data.zoomJoinUrl = null;
          }
          return save(db);
        })
      : await save(prisma);
    return mapDbClientRecord(user);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2025") {
      throw new ApiError("El cliente cambió mientras guardabas. Actualiza la ficha e inténtalo nuevamente.", 409, "CLIENT_CHANGED");
    }
    throw error;
  }
}

/**
 * Marca el llamado de confirmación Zoom (5–10 min antes) como realizado.
 * Disponible para el ejecutivo en seguimiento (tracker) o el asignado.
 */
export async function markClientConfirmationCall(
  userId: string,
  input: { outcome?: string | null; expectedStart?: string | null },
  actor: {
    executiveAccountId: string;
    isAdmin: boolean;
  },
): Promise<UserRecord> {
  const existing = await readClientOrThrow(userId);
  assertExecutiveCanView(existing, actor.executiveAccountId, actor.isAdmin);

  if (
    !actor.isAdmin &&
    !canManageClientAsExecutive(
      existing,
      actor.executiveAccountId,
      false,
    ) &&
    !isClientTrackedBy(existing, actor.executiveAccountId)
  ) {
    throw new ApiError(
      "No tienes permiso para registrar la confirmación de este cliente.",
      403,
      "FORBIDDEN",
    );
  }

  const actorName = await resolveActorDisplayName(
    actor.executiveAccountId,
    actor.isAdmin,
  );
  if (input.expectedStart !== undefined && input.expectedStart !== (existing.nextCallAt?.toISOString() ?? null)) {
    throw new ApiError("El horario cambió. Revisa la reunión antes de confirmarla.", 409, "ZOOM_CHANGED");
  }
  const outcome =
    input.outcome?.trim() ||
    "Confirmación Zoom realizada (recordatorio previo a reunión Premium).";

  const nextNotes = appendPipelineNoteLine(
    existing.pipelineNotes,
    outcome,
    actorName,
  );

  const user = await prisma.user.update({
    where: { id: userId, updatedAt: existing.updatedAt },
    data: {
      confirmationCallAt: null,
      lastCallOutcome: outcome,
      pipelineNotes: nextNotes,
    },
    include: clientRecordInclude,
  });

  return mapDbClientRecord(user);
}

async function assertIsapresPremiumExecutive(
  executiveAccountId: string,
): Promise<void> {
  const account = await prisma.staffAccount.findFirst({
    where: {
      id: executiveAccountId,
      active: true,
      assignmentsSuspended: false,
      OR: [
        {
          role: "EXECUTIVE",
          executiveKind: "ISAPRES_PREMIUM",
          onboardingCompleted: true,
        },
        { role: "ADMIN" },
      ],
    },
    select: {
      id: true,
      role: true,
      executiveKind: true,
      subscriptionStatus: true,
      subscriptionExpiresAt: true,
    },
  });

  if (!account) {
    throw new ApiError(
      "El seleccionado no es un Ejecutivo Isapres Premium ni un administrador elegible.",
      400,
      "INVALID_PREMIUM_EXECUTIVE",
    );
  }

  if (account.role === "ADMIN") return;

  const subscriptionActive = isExecutiveSubscriptionAllowingAccess({
    executiveKind: account.executiveKind,
    subscriptionStatus: account.subscriptionStatus ?? "TRIAL",
    subscriptionExpiresAt: account.subscriptionExpiresAt,
  });

  if (!subscriptionActive) {
    throw new ApiError(
      "El ejecutivo Isapres Premium seleccionado no tiene suscripción activa.",
      400,
      "INVALID_PREMIUM_EXECUTIVE",
    );
  }
}

/**
 * Redirige un cliente a un Ejecutivo Isapres Premium.
 * Flujo Zoom (Zoom o Premium en adaptación) o Admin. Estado destino: NUEVO.
 * autoAssign usa round-robin solo entre Premium elegibles.
 */
export async function redirectClientToIsapresPremium(
  userId: string,
  input: RedirectClientToPremiumInput,
  actor: {
    executiveAccountId: string;
    isAdmin: boolean;
    executiveKind?: ExecutiveKind | null;
    /** Actor autorizado al flujo Zoom (Zoom o Isapres Premium). */
    canRunZoomWorkflow: boolean;
  },
  recoveryId?: string,
): Promise<UserRecord> {
  if (!actor.isAdmin && !actor.canRunZoomWorkflow) {
    throw new ApiError(
      "Solo un Ejecutivo Zoom, Isapres Premium, Isapres o un administrador puede redirigir a Isapres Premium.",
      403,
      "FORBIDDEN",
    );
  }

  if (input.contactMethod !== "ZOOM" && input.contactMethod !== "WHATSAPP") {
    throw new ApiError(
      "Selecciona el método de contacto: Zoom o WhatsApp.",
      400,
      "INVALID_INPUT",
    );
  }

  const existing = await readClientOrThrow(userId);
  if (existing.pipelineStatus === "PAUSADO") throw new ApiError("Reactiva el cliente antes de derivarlo.", 409, "CLIENT_PAUSED");
  assertExecutiveAccess(existing, actor.executiveAccountId, actor.isAdmin);

  let targetId = input.executiveAccountId?.trim() || null;

  if (input.autoAssign) {
    if (!AUTOMATIC_CLIENT_ASSIGNMENT_ENABLED) throw new ApiError(MANUAL_ASSIGNMENT_MESSAGE, 409, "AUTOMATIC_ASSIGNMENT_PAUSED");
    targetId = await pickExecutiveRoundRobin({
      executiveKind: "ISAPRES_PREMIUM",
    });
    if (!targetId) {
      throw new ApiError(
        "No hay ejecutivos Isapres Premium disponibles para asignar.",
        400,
        "NO_PREMIUM_AVAILABLE",
      );
    }
  }

  if (!targetId) {
    throw new ApiError(
      "Selecciona un Ejecutivo Isapres Premium o usa la asignación automática.",
      400,
      "INVALID_INPUT",
    );
  }

  if (targetId === actor.executiveAccountId && !actor.isAdmin) {
    throw new ApiError(
      "Debes redirigir el cliente a otro ejecutivo Isapres Premium.",
      400,
      "INVALID_INPUT",
    );
  }

  await assertIsapresPremiumExecutive(targetId);

  const actorName = await resolveActorDisplayName(
    actor.executiveAccountId,
    actor.isAdmin,
  );

  const appointmentAt = new Date(input.appointmentAt);
  if (Number.isNaN(appointmentAt.getTime())) {
    throw new ApiError(
      "La fecha de atención solicitada no es válida.",
      400,
      "INVALID_INPUT",
    );
  }

  const whenLabel = new Intl.DateTimeFormat("es-CL", {
    timeZone: "America/Santiago",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(appointmentAt);

  const previousAssignedId = existing.assignedExecutiveId;
  const executiveId = targetId;
  const persistRedirect = async (db: Prisma.TransactionClient, current: User, agenda?: Prisma.UserUpdateInput) => {
    const trackerId = current.assignedExecutiveId && current.assignedExecutiveId !== executiveId
      ? current.assignedExecutiveId
      : !actor.isAdmin && actor.executiveAccountId !== executiveId
        ? actor.executiveAccountId
        : current.trackingExecutiveId !== executiveId ? current.trackingExecutiveId : null;
    const nextCallAt = agenda?.nextCallAt instanceof Date ? agenda.nextCallAt : appointmentAt;
    const nextNotes = appendPipelineNoteLine(
      typeof agenda?.pipelineNotes === "string" ? agenda.pipelineNotes : current.pipelineNotes,
      `Redirigido a Ejecutivo Isapres Premium. Contacto: ${CLIENT_CONTACT_METHOD_LABELS[input.contactMethod]}. Atención solicitada: ${whenLabel}. Confirmación Zoom ~${CONFIRMATION_CALL_LEAD_MINUTES} min antes.`,
      actorName,
    );
    const user = await db.user.update({
      where: { id: userId, updatedAt: current.updatedAt },
      data: {
        ...agenda,
        assignedExecutive: { connect: { id: executiveId } },
        ...(trackerId ? { trackingExecutive: { connect: { id: trackerId } } } : {}),
        pipelineStatus: "NUEVO",
        pipelineNotes: nextNotes,
        lastCallOutcome: `Redirigido a Isapres Premium · ${CLIENT_CONTACT_METHOD_LABELS[input.contactMethod]} · ${whenLabel}`,
        preferredContactMethod: input.contactMethod,
        nextCallAt,
        confirmationCallAt: computeConfirmationCallAt(nextCallAt),
      },
      include: clientRecordInclude,
    });
    await db.quote.updateMany({
      where: { userId, executiveAccountId: null },
      data: { executiveAccountId: executiveId },
    });
    return user;
  };

  let updated: UserRecord & { emailStatus?: import("@/types/zoom-meeting").ZoomEmailStatus };
  let redirected = true;
  if (isDirectZoomEnabled() && input.contactMethod === "ZOOM") {
    if (!input.zoomTeam) throw new ApiError("Selecciona un equipo Zoom.", 400, "ZOOM_INVALID_TEAM");
    const result = await scheduleDirectZoomMeeting({
      clientId: userId, team: input.zoomTeam, startsAt: recoveryId ? appointmentAt : parseZoomStart(input.appointmentAt), recoveryId,
      actor: { ...actor, name: actorName }, redirect: { targetId: executiveId, apply: persistRedirect },
    });
    updated = { ...result.client, emailStatus: result.emailStatus };
    redirected = result.redirected;
  } else {
    if (isDirectZoomEnabled() && await findActiveZoomMeeting(prisma, userId)) {
      throw new ApiError("Cancela la reunión Zoom antes de derivar por otro canal.", 409, "ZOOM_MANAGED_MEETING");
    }
    updated = mapDbClientRecord(await prisma.$transaction((db) => persistRedirect(db, existing)));
  }

  if (redirected && previousAssignedId !== targetId && (!recoveryId || process.env.ZOOM_EMAIL_MODE === "send")) {
    queueExecutiveClientAssignmentEmail({
      clientUserId: userId,
      executiveAccountId: targetId,
      assignmentType: "manual",
    });
  }

  return updated;
}

export type RedirectEligibleStaff = {
  id: string;
  fullName: string;
  email: string;
  executiveKind: ExecutiveKind | null;
  realm: StaffRealm;
};

export async function listPremiumExecutivesForRedirect(): Promise<
  RedirectEligibleStaff[]
> {
  return listExecutivesForRedirect("ISAPRES_PREMIUM");
}

export async function listExecutivesForRedirect(
  executiveKind: ExecutiveKind,
): Promise<RedirectEligibleStaff[]> {
  const rows = await listEligibleExecutivesForAssignment({
    executiveKind,
    withProfile: true,
  });

  return rows.map((row) => ({
    id: row.id,
    fullName: row.fullName ?? (row.realm === "admin" ? "Administrador" : "Ejecutivo"),
    email: row.email ?? "",
    executiveKind: row.executiveKind ?? executiveKind,
    realm: row.realm ?? "executive",
  }));
}

async function assertEligibleExecutiveOfKind(
  executiveAccountId: string,
  expectedKind: ExecutiveKind,
  label: string,
): Promise<void> {
  if (!isClientAssignableExecutiveKind(expectedKind)) {
    throw new ApiError(
      "Prohibido: Membresía Isapres Premium no puede recibir clientes asignados.",
      400,
      "MEMBERSHIP_ASSIGNMENT_FORBIDDEN",
    );
  }

  const includeAdmin = adminCanReceiveAssignmentsForKind(expectedKind);

  const account = await prisma.staffAccount.findFirst({
    where: {
      id: executiveAccountId,
      active: true,
      assignmentsSuspended: false,
      OR: [
        {
          role: "EXECUTIVE",
          executiveKind: expectedKind,
          onboardingCompleted: true,
        },
        ...(includeAdmin ? [{ role: "ADMIN" as const }] : []),
      ],
    },
    select: {
      id: true,
      role: true,
      executiveKind: true,
      subscriptionStatus: true,
      subscriptionExpiresAt: true,
    },
  });

  if (!account) {
    throw new ApiError(
      includeAdmin
        ? `El seleccionado no es un ${label} ni un administrador elegible.`
        : `El ejecutivo seleccionado no es un ${label} elegible.`,
      400,
      "INVALID_TARGET_EXECUTIVE",
    );
  }

  if (account.role === "ADMIN") return;

  const subscriptionActive = isExecutiveSubscriptionAllowingAccess({
    executiveKind: account.executiveKind,
    subscriptionStatus: account.subscriptionStatus ?? "TRIAL",
    subscriptionExpiresAt: account.subscriptionExpiresAt,
  });

  if (!subscriptionActive) {
    throw new ApiError(
      `El ${label} seleccionado no tiene suscripción activa.`,
      400,
      "INVALID_TARGET_EXECUTIVE",
    );
  }
}

/**
 * Reasigna un cliente desde Isapres Premium hacia Zoom o Isapres.
 *
 * Estados destino (documentados):
 * - ZOOM → `NO_CONTESTA` (motivo: sin contacto; reinicia el ciclo en Zoom).
 * - ISAPRES → `RECEPCIONADO` (requiere recepción registrada en la ficha).
 *
 * Solo Premium (asignado) o Admin.
 */
export async function redirectClientFromIsapresPremium(
  userId: string,
  input: RedirectClientFromPremiumInput,
  actor: {
    executiveAccountId: string;
    isAdmin: boolean;
    isPremium: boolean;
  },
  targetKind: PremiumRedirectTargetKind,
): Promise<UserRecord> {
  if (!actor.isAdmin && !actor.isPremium) {
    throw new ApiError(
      "Solo un Ejecutivo Isapres Premium o un administrador puede realizar esta reasignación.",
      403,
      "FORBIDDEN",
    );
  }

  if (targetKind !== "ZOOM" && targetKind !== "ISAPRES") {
    throw new ApiError("Destino de reasignación inválido.", 400, "INVALID_INPUT");
  }

  const existing = await readClientOrThrow(userId);
  if (existing.pipelineStatus === "PAUSADO") throw new ApiError("Reactiva el cliente antes de derivarlo.", 409, "CLIENT_PAUSED");
  assertExecutiveAccess(existing, actor.executiveAccountId, actor.isAdmin);

  const kindLabel =
    targetKind === "ZOOM" ? "Ejecutivo Zoom" : "Ejecutivo Isapres";
  const kindLabelShort = targetKind === "ZOOM" ? "Zoom" : "Isapres";

  let targetId = input.executiveAccountId?.trim() || null;

  if (input.autoAssign) {
    if (!AUTOMATIC_CLIENT_ASSIGNMENT_ENABLED) throw new ApiError(MANUAL_ASSIGNMENT_MESSAGE, 409, "AUTOMATIC_ASSIGNMENT_PAUSED");
    targetId = await pickExecutiveRoundRobin({ executiveKind: targetKind });
    if (!targetId) {
      throw new ApiError(
        `No hay ${kindLabel} disponibles para asignar.`,
        400,
        "NO_TARGET_AVAILABLE",
      );
    }
  }

  if (!targetId) {
    throw new ApiError(
      `Selecciona un ${kindLabel} o usa la asignación automática.`,
      400,
      "INVALID_INPUT",
    );
  }

  if (targetId === actor.executiveAccountId && !actor.isAdmin) {
    throw new ApiError(
      `Debes reasignar el cliente a otro ${kindLabel}.`,
      400,
      "INVALID_INPUT",
    );
  }

  await assertEligibleExecutiveOfKind(targetId, targetKind, kindLabel);

  if (targetKind === "ISAPRES") {
    const receipt = validateClosedRecord(parseClientClosedRecord(existing.pipelineClosedRecord));
    if (!receipt) {
      throw new ApiError(
        "Completa el registro de Recepcionado con Isapre y fecha efectiva en la ficha antes de derivar a Isapres.",
        400,
        "INVALID_CLOSED_RECORD",
      );
    }
  }

  const actorName = await resolveActorDisplayName(
    actor.executiveAccountId,
    actor.isAdmin,
  );

  // ZOOM: sin contacto → NO_CONTESTA (devolución). ISAPRES: aceptó → RECEPCIONADO.
  const nextStatus = premiumHandoffPipelineStatus(targetKind);
  const reasonNote =
    targetKind === "ZOOM"
      ? "Sin contacto con el cliente."
      : "Recepción registrada en la ficha; derivado al ejecutivo Isapres.";
  const handoffNote =
    targetKind === "ZOOM"
      ? `Devuelto a ${kindLabel}. ${reasonNote}`
      : `Recepcionado por ${kindLabel}. ${reasonNote}`;
  const handoffOutcome =
    targetKind === "ZOOM"
      ? `Devuelto a Zoom · ${reasonNote}`
      : `Recepcionado por ${kindLabelShort} · ${reasonNote}`;

  const nextNotes = appendPipelineNoteLine(
    existing.pipelineNotes,
    handoffNote,
    actorName,
  );

  const previousAssignedId = existing.assignedExecutiveId;
  const user = await prisma.user.update({
    where: { id: userId, updatedAt: existing.updatedAt },
    data: {
      assignedExecutive: { connect: { id: targetId } },
      pipelineStatus: nextStatus,
      pipelineNotes: nextNotes,
      lastCallOutcome: handoffOutcome,
      ...clearTrackingFields(),
    },
    include: clientRecordInclude,
  }).catch((error: unknown) => {
    if (error && typeof error === "object" && "code" in error && error.code === "P2025") {
      throw new ApiError("El cliente cambió mientras guardabas. Actualiza la ficha e inténtalo nuevamente.", 409, "CLIENT_CHANGED");
    }
    throw error;
  });

  await prisma.quote.updateMany({
    where: { userId, executiveAccountId: null },
    data: { executiveAccountId: targetId },
  });

  if (previousAssignedId !== targetId) {
    queueExecutiveClientAssignmentEmail({
      clientUserId: userId,
      executiveAccountId: targetId,
      assignmentType: "manual",
    });
  }

  return mapDbClientRecord(user);
}
