import type { ClientPipelineStatus } from "@/types/client-pipeline";
import type { ExecutiveKind } from "@/types/staff-account";

export type CalendarMeetingStatus = "PENDING" | "REMINDER_SENT" | "CONFIRMED" | "CANCELED" | "COMPLETED" | "NO_SHOW";

/** La confirmación de la reserva no acredita asistencia. */
export interface CalendarCallEvent {
  id: string;
  clientId: string;
  clientName: string;
  startsAt: string;
  title: string;
  kind: "call" | "confirmation" | "reminder";
  meetingStatus?: CalendarMeetingStatus;
  clientConfirmedAt?: string | null;
  manualConfirmedAt?: string | null;
  zoomEndsAt?: string;
  scheduledById?: string | null;
  scheduledByName?: string | null;
  /** Id interno de la reserva activa, nunca el identificador externo de Zoom. */
  zoomBookingId?: string | null;
  canManageZoom?: boolean;
  /** Canal preferido (Zoom / WhatsApp) para colorear el evento. */
  contactMethod?: "ZOOM" | "WHATSAPP" | null;
  /** Nota libre del recordatorio / gestión. */
  reminderNote?: string | null;
  /** Equipo Calendly si hay booking / asignación. */
  calendlyTeam?: "EQUIPO_1" | "EQUIPO_2" | "EQUIPO_3" | null;
  zoomTeam?: import("@/lib/calendly/labels").CalendlyTeamId | null;
  /** Link Zoom para unirse. */
  zoomJoinUrl?: string | null;
  /** Datos del cliente para el detalle de la reunión. */
  clientEmail?: string | null;
  clientPhone?: string | null;
  clientRut?: string | null;
  pipelineStatus?: ClientPipelineStatus | null;
  /** Ejecutivo a cargo del cliente. */
  assignedExecutiveId?: string | null;
  assignedExecutiveName?: string | null;
  assignedExecutiveKind?: ExecutiveKind | null;
  /** Ejecutivo en seguimiento post-handoff. */
  trackingExecutiveId?: string | null;
  trackingExecutiveName?: string | null;
}
