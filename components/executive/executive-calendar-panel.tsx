"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  AdminFormModal,
  AdminPanel,
  AdminRefreshButton,
} from "@/components/admin/admin-data-table";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ZoomNotificationChoice, zoomNoticeMessage } from "./zoom-notification-choice";
import type { ZoomEmailStatus } from "@/types/zoom-meeting";
import { meetingDayStart, meetingTime } from "@/lib/zoom/schedule";
import { santiagoDateKey } from "@/lib/client-pipeline/agenda-urgency";
import { manageZoomMeeting } from "@/lib/api/admin-client";
import { syncClientMutationCache } from "@/lib/query/executive-cache";
import { ClientPipelineStatusBadge } from "@/components/executive/client-pipeline-status-badge";
import { ClientRutCell } from "@/components/executive/client-rut-cell";
import { CalendarZoomEditor } from "./calendar-zoom-editor";
import type { ExecutiveToastTone } from "@/hooks/use-executive-toast";
import { Button } from "@/components/ui/button";
import { useStaffSession } from "@/hooks/use-auth-session";
import { useExecutiveCalendarQuery } from "@/hooks/query/use-executive-calendar-query";
import { getStaffRoleLabel } from "@/lib/auth/staff-role";
import { isTrackingOnlyForExecutive } from "@/lib/client-pipeline/tracking";
import { CALENDLY_TEAM_LABELS } from "@/lib/calendly/labels";
import {
  staffClientHref,
  staffExecutiveHref,
  type StaffClientFlowId,
  type StaffClientGestionAction,
} from "@/lib/staff/staff-sections";
import { openStaffClient } from "@/lib/staff/staff-client-navigation";
import { ui } from "@/lib/ui-tokens";
import { joinClasses } from "@/lib/utils";
import { IconBell, IconClock, IconInfo, IconMail, IconPhone, IconUser, IconVideo, IconWhatsApp } from "./executive-icons";
import type { CalendarCallEvent, CalendarMeetingStatus } from "@/types/calendar";
import { CLIENT_CONTACT_METHOD_LABELS } from "@/types/client-pipeline";
import {
  ACTIVITY_LABELS, STATUS_LABELS, calendarExecutiveName, filterCalendarEvents,
  type CalendarActivity, type CalendarExecutive,
} from "@/lib/executive/calendar-filters";
import type { ExecutiveKind } from "@/types/staff-account";

type CalendarQuickAction = {
  id: string;
  label: string;
  variant: "secondary" | "info" | "warning" | "danger";
} & ({ href: string } | { zoom: "copy" | "edit" | "cancel" });

function resolveCalendarProtocolFlow(input: {
  executiveKind: ExecutiveKind | null;
  isAdmin: boolean;
  isTrackingOnly: boolean;
  event: CalendarCallEvent;
}): StaffClientFlowId {
  if (input.isTrackingOnly || input.event.kind === "confirmation") {
    return "seguimiento";
  }
  if (input.executiveKind === "ZOOM") return "zoom";
  if (input.executiveKind === "ISAPRES") return "isapres";
  if (input.executiveKind === "ISAPRES_PREMIUM" || input.isAdmin) {
    return "premium";
  }
  return "zoom";
}

function buildCalendarQuickActions(input: {
  event: CalendarCallEvent;
  executiveKind: ExecutiveKind | null;
  isAdmin: boolean;
  isTrackingOnly: boolean;
}): CalendarQuickAction[] {
  const { event, executiveKind, isAdmin, isTrackingOnly } = input;
  const flow = resolveCalendarProtocolFlow({
    executiveKind,
    isAdmin,
    isTrackingOnly,
    event,
  });
  const clientHref = (gestion?: StaffClientGestionAction) =>
    staffClientHref(event.clientId, { flow, gestion });

  if (event.meetingStatus === "CANCELED" || event.meetingStatus === "COMPLETED" || event.meetingStatus === "NO_SHOW") return [];

  const actions: CalendarQuickAction[] = [];
  if (event.zoomJoinUrl) {
    actions.push({ id: "copy-zoom", label: "Copiar link", zoom: "copy", variant: "secondary" });
  }
  if (event.kind === "call" && (event.zoomBookingId || event.contactMethod === "ZOOM" || event.zoomJoinUrl)) {
    if (!event.zoomBookingId) {
      actions.push({ id: "legacy-zoom", label: "Gestionar en ficha", variant: "info", href: clientHref("reschedule") });
    } else if (event.canManageZoom && !isTrackingOnly) {
      actions.push(
        { id: "edit-zoom", label: "Editar reunión Zoom", zoom: "edit", variant: "info" },
        { id: "cancel-zoom", label: "Cancelar Zoom", zoom: "cancel", variant: "danger" },
      );
    }
    return actions;
  }

  if (event.kind === "confirmation") {
    actions.push({
      id: "confirm-zoom",
      label: "Confirmar reunión Zoom",
      variant: "warning",
      href: clientHref("confirm_zoom"),
    });
  } else if (event.kind === "reminder") {
    actions.push({
      id: "edit-reminder",
      label: "Editar recordatorio",
      variant: "warning",
      href: clientHref("reminder"),
    });
  } else if (event.kind === "call") {
    actions.push({
      id: "edit-call",
      label: "Editar llamado",
      variant: "info",
      href: clientHref("reschedule"),
    });
  }

  if (
    !isTrackingOnly &&
    (executiveKind === "ZOOM" ||
      executiveKind === "ISAPRES_PREMIUM" ||
      isAdmin) &&
    event.kind !== "reminder"
  ) {
    actions.push({
      id: "reminder",
      label: "Recordatorio",
      variant: "warning",
      href: clientHref("reminder"),
    });
  }

  actions.push({
    id: "ficha",
    label: "Ver ficha del cliente",
    variant: "secondary",
    href: clientHref(),
  });

  return actions;
}

type CalendarView = "month" | "week" | "day" | "year";

/** Semana lun–dom (estándar Chile / es-CL). */
const WEEKDAY_LABELS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"] as const;

const HOUR_SLOTS = Array.from({ length: 13 }, (_, index) => 8 + index); // 8:00–20:00

const VIEW_OPTIONS: Array<{ value: CalendarView; label: string }> = [
  { value: "month", label: "Mes" },
  { value: "week", label: "Semana" },
  { value: "day", label: "Día" },
  { value: "year", label: "Año" },
];

const EMPTY_HINT = "No hay eventos en este periodo.";

// Cursor dates represent calendar cells. Only range boundaries and events are instants.
function calendarCursor(instant: Date) {
  return new Date(santiagoDateKey(instant) + "T12:00:00");
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** Lunes de la semana que contiene `date` (lun=0 … dom=6). */
function startOfWeekMonday(date: Date): Date {
  const day = startOfDay(date);
  const weekday = (day.getDay() + 6) % 7;
  day.setDate(day.getDate() - weekday);
  return day;
}

function addDays(date: Date, amount: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + amount);
  return next;
}

function addMonths(date: Date, amount: number): Date {
  return new Date(date.getFullYear(), date.getMonth() + amount, 1);
}

function addYears(date: Date, amount: number): Date {
  return new Date(date.getFullYear() + amount, date.getMonth(), 1);
}

const shortMonth = new Intl.DateTimeFormat("es-CL", { month: "short" });
const shortWeekday = new Intl.DateTimeFormat("es-CL", { weekday: "short" });

function formatPeriodTitle(view: CalendarView, cursor: Date): string {
  const year = cursor.getFullYear();
  if (view === "year") return String(year);
  if (view === "month") return `${capitalizeMonth(cursor)} ${year}`;
  if (view === "day") {
    const weekday = shortWeekday.format(cursor);
    return `${weekday.charAt(0).toUpperCase() + weekday.slice(1)}, ${cursor.getDate()} ${shortMonth.format(cursor)} ${year}`;
  }

  const start = startOfWeekMonday(cursor);
  const end = addDays(start, 6);
  let from = String(start.getDate());
  if (start.getMonth() !== end.getMonth()) from += " " + shortMonth.format(start);
  if (start.getFullYear() !== end.getFullYear()) from += " " + start.getFullYear();
  return `${from} – ${end.getDate()} ${shortMonth.format(end)} ${end.getFullYear()}`;
}

function capitalizeMonth(date: Date): string {
  const label = new Intl.DateTimeFormat("es-CL", { month: "long" }).format(date);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function formatEventTime(iso: string): string {
  return meetingTime(new Date(iso));
}

function formatEventDate(iso: string): string {
  const formatted = new Intl.DateTimeFormat("es-CL", {
    timeZone: "America/Santiago",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(iso));
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

function dayKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function eventDayKey(event: CalendarCallEvent): string {
  return santiagoDateKey(event.startsAt) ?? "";
}

function eventsForDay(
  events: CalendarCallEvent[],
  day: Date,
): CalendarCallEvent[] {
  const key = dayKey(day);
  return events.filter((event) => eventDayKey(event) === key);
}

function eventsForHour(
  events: CalendarCallEvent[],
  day: Date,
  hour: number,
): CalendarCallEvent[] {
  return eventsForDay(events, day).filter(
    (event) => Number(formatEventTime(event.startsAt).slice(0, 2)) === hour,
  );
}

interface MonthCell {
  date: Date;
  inCurrentMonth: boolean;
}

function buildMonthCells(cursor: Date): MonthCell[] {
  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const firstOfMonth = new Date(year, month, 1);
  const gridStart = startOfWeekMonday(firstOfMonth);
  const cells: MonthCell[] = [];

  for (let index = 0; index < 42; index += 1) {
    const date = addDays(gridStart, index);
    cells.push({
      date,
      inCurrentMonth: date.getMonth() === month,
    });
  }

  return cells;
}

function buildWeekDays(cursor: Date): Date[] {
  const weekStart = startOfWeekMonday(cursor);
  return Array.from({ length: 7 }, (_, index) => addDays(weekStart, index));
}

function getVisibleRange(
  view: CalendarView,
  cursor: Date,
): { from: Date; to: Date } {
  if (view === "month") {
    const cells = buildMonthCells(cursor);
    const from = startOfDay(cells[0].date);
    const to = addDays(startOfDay(cells[41].date), 1);
    return { from, to };
  }
  if (view === "week") {
    const from = startOfWeekMonday(cursor);
    return { from, to: addDays(from, 7) };
  }
  if (view === "day") {
    const from = startOfDay(cursor);
    return { from, to: addDays(from, 1) };
  }
  const from = new Date(cursor.getFullYear(), 0, 1);
  return { from, to: new Date(cursor.getFullYear() + 1, 0, 1) };
}

function shiftCursor(view: CalendarView, cursor: Date, direction: -1 | 1): Date {
  switch (view) {
    case "month":
      return addMonths(cursor, direction);
    case "week":
      return addDays(cursor, direction * 7);
    case "day":
      return addDays(cursor, direction);
    case "year":
      return addYears(cursor, direction);
  }
}

function EmptyBanner({ compact = false }: { compact?: boolean }) {
  return (
    <p
      className={joinClasses(
        "text-muted",
        compact ? "text-[11px] leading-snug" : "text-sm",
      )}
    >
      {EMPTY_HINT}
    </p>
  );
}

function eventChipClass(event: CalendarCallEvent): string {
  if (event.kind === "reminder") {
    return "bg-amber-100 font-medium text-amber-950 ring-1 ring-amber-300/70";
  }
  if (event.contactMethod === "WHATSAPP") {
    return "bg-[#25D366]/20 font-medium text-[#0f7a4a] ring-1 ring-[#25D366]/35";
  }
  if (event.contactMethod === "ZOOM") {
    return "bg-sky-100 font-medium text-sky-900 ring-1 ring-sky-300/60";
  }
  return "bg-primary/12 font-medium text-primary-dark";
}

function contactDotClass(
  events: CalendarCallEvent[],
  isToday = false,
): string {
  if (isToday) return "bg-white";
  const methods = new Set(
    events
      .map((event) => event.contactMethod)
      .filter((value): value is "ZOOM" | "WHATSAPP" => Boolean(value)),
  );
  if (methods.size === 1 && methods.has("WHATSAPP")) return "bg-[#25D366]";
  if (methods.size === 1 && methods.has("ZOOM")) return "bg-sky-500";
  return "bg-primary";
}

const STATUS_ICON_STYLES = {
  PENDING: "bg-white text-slate-500",
  REMINDER_SENT: "bg-amber-100 text-amber-800",
  CONFIRMED: "bg-[#16a34a] text-white",
  CANCELED: "bg-white text-red-600",
  COMPLETED: "bg-[#16a34a] text-white",
  NO_SHOW: "bg-orange-600 text-white",
} satisfies Record<CalendarMeetingStatus, string>;

function MeetingStatusIcon({ status }: { status: CalendarMeetingStatus }) {
  const label = STATUS_LABELS[status];
  const icon = (
    <span aria-hidden="true" className={joinClasses(
      "inline-flex size-5 shrink-0 items-center justify-center rounded-md shadow-sm ring-1 ring-inset ring-current/15",
      STATUS_ICON_STYLES[status],
    )}>
      {status === "PENDING" ? <IconClock className="size-3.5" /> :
        status === "NO_SHOW" ? <span className="text-sm font-bold">!</span> :
        status === "REMINDER_SENT" ? <IconMail className="size-3.5" /> : (
        <svg aria-hidden="true" className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth={status === "CANCELED" ? 2.8 : 3.5} strokeLinecap="round" strokeLinejoin="round">
          <path d={status === "CANCELED" ? "M6 6l12 12M6 18L18 6" : "M4 12l5 5L20 6"} />
        </svg>
      )}
    </span>
  );
  return (
    <span role="img" aria-label={label} title={label} className="inline-flex shrink-0 gap-0.5 align-middle">
      {icon}
      {status === "COMPLETED" && icon}
    </span>
  );
}

function calendarFilterStyle(active: boolean) {
  return joinClasses(
    "h-11 w-full min-w-0 cursor-pointer truncate rounded-lg border px-2 text-xs font-medium focus-visible:outline-primary @min-[56rem]:h-9 @min-[90rem]:text-sm",
    active ? "border-primary bg-sky-50 text-primary-dark" : "border-border bg-white text-foreground hover:border-primary/50",
  );
}

function CalendarLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-foreground @min-[75rem]:flex-nowrap @min-[75rem]:gap-x-1.5 @min-[75rem]:text-[11px] @min-[94rem]:gap-x-2 @min-[94rem]:text-xs">
      {(["REMINDER_SENT", "CONFIRMED", "CANCELED", "COMPLETED", "NO_SHOW"] as const).map((status) => (
        <span key={status} className="inline-flex items-center gap-1 whitespace-nowrap">
          <MeetingStatusIcon status={status} />
          {status === "CONFIRMED" ? "Confirmada" : STATUS_LABELS[status]}
        </span>
      ))}
    </div>
  );
}

function EventChip({ event, dense = false, onSelect }: {
  event: CalendarCallEvent;
  dense?: boolean;
  onSelect: (event: CalendarCallEvent) => void;
}) {
  const time = formatEventTime(event.startsAt);
  const executive = calendarExecutiveName(event);
  const executiveLabel = event.kind === "call" ? "Agendado por" : "Ejecutivo";
  const status = event.meetingStatus;
  const label = [time, event.title, executiveLabel + ": " + executive, status && STATUS_LABELS[status],
    event.clientConfirmedAt ? "Confirmada por el cliente" : event.manualConfirmedAt && "Confirmada manualmente"].filter(Boolean).join(" · ");
  const ChannelIcon = event.kind === "reminder" ? IconBell : event.kind === "confirmation" ? IconPhone :
    event.contactMethod === "ZOOM" ? IconVideo : event.contactMethod === "WHATSAPP" ? IconWhatsApp : IconPhone;
  return (
    <button type="button" title={label} aria-label={`Ver ${event.kind === "reminder" ? "recordatorio" : "reunión"}: ${label}`}
      onClick={() => onSelect(event)}
      className={joinClasses(
        "block w-full min-w-0 space-y-1 rounded-lg text-left transition hover:brightness-95 focus-visible:outline-2 focus-visible:outline-primary",
        eventChipClass(event),
        dense ? "p-2 text-xs" : "px-3 py-2.5 text-sm",
      )}
    >
      <span className="flex items-center gap-1.5 font-semibold tabular-nums">
        <ChannelIcon className="size-4 shrink-0" />
        {time}
        {status && <span className="ml-auto"><MeetingStatusIcon status={status} /></span>}
      </span>
      <span className="block wrap-anywhere font-bold leading-snug text-primary-dark">{event.clientName}</span>
      {status === "REMINDER_SENT" && <span className="block text-[11px] font-semibold text-amber-900">{STATUS_LABELS[status]}</span>}
      {event.clientConfirmedAt && <span className="block text-[11px] font-semibold text-emerald-800">Cliente confirmó</span>}
      {event.manualConfirmedAt && !event.clientConfirmedAt && <span className="block text-[11px] font-semibold text-emerald-800">Confirmada manualmente</span>}
      {status === "NO_SHOW" && <span className="block text-[11px] font-semibold text-orange-800">No asistió</span>}
      {event.kind !== "call" && <span className="block wrap-anywhere text-xs">
        {event.kind === "confirmation" ? "Confirmar Zoom" : event.reminderNote || "Recordatorio"}
      </span>}
      <span className="flex items-start gap-1 text-[11px] leading-4 text-slate-700">
        <IconUser className="mt-px size-3.5 shrink-0" />
        <span className="wrap-anywhere"><span className="sr-only">{executiveLabel}: </span>{executive}</span>
      </span>
    </button>
  );
}

function MeetingDetailField({ label, children, wide }: {
  label: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <div className={joinClasses("min-w-0 space-y-0.5 wrap-anywhere", wide && "col-span-full")}>
      <dt className="text-sm font-bold text-primary-dark">{label}</dt>
      <dd className="text-sm text-slate-700">{children}</dd>
    </div>
  );
}

const MANUAL_STATUSES = ["CONFIRMED", "COMPLETED", "NO_SHOW", "CANCELED"] as const;
type ManualStatus = typeof MANUAL_STATUSES[number];

function MeetingStatusDialog({ event, onBack, onCancelMeeting, onSaved }: {
  event: CalendarCallEvent;
  onBack: () => void;
  onCancelMeeting: () => void;
  onSaved: (message: string) => void;
}) {
  const cache = useQueryClient();
  const [selection, setSelection] = useState<ManualStatus>();
  const [now, setNow] = useState(() => Date.now());
  const end = Date.parse(event.zoomEndsAt ?? "");
  useEffect(() => {
    if (!Number.isFinite(end) || end <= now) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(end - now, 60_000));
    return () => window.clearTimeout(timer);
  }, [end, now]);
  const ended = end <= now;
  const alreadyConfirmed = Boolean(event.clientConfirmedAt || event.manualConfirmedAt);
  const options = {
    CONFIRMED: {
      disabled: alreadyConfirmed || ended,
      detail: alreadyConfirmed ? "La asistencia ya está confirmada." : ended ? "El horario ya terminó." :
        "Registrar que el cliente confirmó por otro medio.",
    },
    COMPLETED: { disabled: !ended, detail: "La reunión se llevó a cabo." },
    NO_SHOW: { disabled: !ended, detail: "El cliente no se presentó a la reunión." },
    CANCELED: { disabled: false, detail: "Cancelar en Zoom y elegir si se avisa al cliente." },
  };
  const save = useMutation({
    retry: false,
    mutationFn: (status: Exclude<ManualStatus, "CANCELED">) => {
      if (!event.zoomBookingId || !event.canManageZoom) throw new Error("La reserva no está disponible.");
      return manageZoomMeeting(event.clientId, {
        action: "attendance", meetingId: event.zoomBookingId, expectedStart: event.startsAt, status,
      });
    },
    onSuccess: ({ client }, status) => {
      syncClientMutationCache(cache, client);
      onSaved(status === "CONFIRMED" ? "Asistencia confirmada manualmente." :
        status === "COMPLETED" ? "Reunión marcada como realizada." : "Se registró que el cliente no asistió.");
    },
  });
  return (
    <AdminFormModal open size="md" title="Cambiar estado de la reunión"
      onClose={() => { if (!save.isPending) onBack(); }}>
      <div className="space-y-4 text-sm text-primary-dark">
        <div>
          <p className="font-bold wrap-anywhere">{event.clientName}</p>
          <p>{formatEventDate(event.startsAt)} · {formatEventTime(event.startsAt)} h</p>
        </div>
        <fieldset className="space-y-2" disabled={save.isPending}>
          <legend className="sr-only">Nuevo estado</legend>
          {MANUAL_STATUSES.map(status => {
            const { disabled, detail } = options[status];
            return (
              <label key={status} className={joinClasses(
                "flex items-center gap-3 rounded-lg border p-3",
                disabled ? "border-border bg-slate-50 text-slate-500" : selection === status ?
                  "cursor-pointer border-primary bg-sky-50" : "cursor-pointer border-border hover:bg-slate-50",
              )}>
                <input type="radio" name="meeting-status" value={status} checked={!disabled && selection === status}
                  disabled={disabled} onChange={() => { setSelection(status); save.reset(); }} />
                <span className="flex-1">
                  <span className="flex items-center gap-2 font-bold">
                    <span aria-hidden="true"><MeetingStatusIcon status={status} /></span>
                    {status === "CONFIRMED" ? "Confirmada" : STATUS_LABELS[status]}
                  </span>
                  <span className="mt-1 block text-xs">{detail}</span>
                </span>
              </label>
            );
          })}
        </fieldset>
        {!ended && <p className="text-xs text-slate-600">«Realizada» y «No asistió» se habilitan al terminar la reunión.</p>}
        {save.isError && <p role="alert" className="text-danger">{save.error.message}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" disabled={save.isPending} onClick={onBack}>Volver</Button>
          <Button disabled={!selection || options[selection].disabled || save.isPending || save.isSuccess}
            onClick={() => {
              if (selection === "CANCELED") onCancelMeeting();
              else if (selection) save.mutate(selection);
            }}>
            {save.isPending ? "Guardando…" : selection === "CANCELED" ? "Continuar" : "Guardar estado"}
          </Button>
        </div>
      </div>
    </AdminFormModal>
  );
}

function CancelZoomDialog({ event, onBack, onCanceled }: {
  event: CalendarCallEvent;
  onBack: () => void;
  onCanceled: (status?: ZoomEmailStatus) => void;
}) {
  const cache = useQueryClient();
  const [notify, setNotify] = useState(false);
  const cancel = useMutation({
    retry: false,
    mutationFn: () => {
      if (!event.zoomBookingId || !event.canManageZoom) throw new Error("La reserva no está disponible.");
      return manageZoomMeeting(event.clientId, {
        action: "cancel", meetingId: event.zoomBookingId, expectedStart: event.startsAt,
        notifyClient: notify, expectedEmail: notify ? event.clientEmail?.trim() : undefined,
      });
    },
    onSuccess: ({ client, emailStatus }) => {
      syncClientMutationCache(cache, client);
      onCanceled(emailStatus);
    },
  });
  return (
    <AdminFormModal open size="md" title="¿Cancelar la reunión de Zoom?"
      onClose={() => { if (!cancel.isPending) onBack(); }}>
      <div className="space-y-4 text-sm">
        <div className="space-y-1 rounded-lg bg-slate-50 p-4 text-primary-dark">
          <p className="font-bold wrap-anywhere">{event.clientName}</p>
          <p>{formatEventDate(event.startsAt)} · {formatEventTime(event.startsAt)} h</p>
          {event.zoomTeam && <p>{CALENDLY_TEAM_LABELS[event.zoomTeam]}</p>}
        </div>
        <p>El enlace dejará de funcionar y la reunión quedará marcada como cancelada en el calendario.</p>
        <ZoomNotificationChoice email={event.clientEmail} notify={notify} onChange={setNotify} disabled={cancel.isPending} />
        {cancel.isError && <p role="alert" className="text-danger">{cancel.error.message}</p>}
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
          <Button variant="ghost" disabled={cancel.isPending} onClick={onBack}>Mantener reunión</Button>
          <Button variant="danger" disabled={cancel.isPending || cancel.isSuccess} onClick={() => cancel.mutate()}>
            {cancel.isPending ? "Cancelando…" : "Confirmar cancelación"}
          </Button>
        </div>
      </div>
    </AdminFormModal>
  );
}

function MeetingDetailModal({
  event,
  onClose,
  onOpenHref,
  onOpenExecutive,
  onEditZoom,
  onStatusSaved,
  onCanceled,
  quickActions,
}: {
  event: CalendarCallEvent;
  onClose: () => void;
  onOpenHref: (href: string) => void;
  onOpenExecutive: (executiveId: string) => void;
  onEditZoom: () => void;
  onStatusSaved: (message: string) => void;
  onCanceled: (status?: ZoomEmailStatus) => void;
  quickActions: CalendarQuickAction[];
}) {
  const [changingStatus, setChangingStatus] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "manual">("idle");

  async function copyLink() {
    if (!event.zoomJoinUrl) return;
    try {
      await navigator.clipboard.writeText(event.zoomJoinUrl);
      setCopyState("copied");
    } catch {
      setCopyState("manual");
    }
  }

  if (confirmCancel) {
    return <CancelZoomDialog event={event} onBack={() => setConfirmCancel(false)} onCanceled={onCanceled} />;
  }

  if (changingStatus && event.canManageZoom && event.zoomBookingId) {
    return <MeetingStatusDialog event={event} onBack={() => setChangingStatus(false)}
      onCancelMeeting={() => setConfirmCancel(true)} onSaved={onStatusSaved} />;
  }

  const channelLabel =
    event.kind === "reminder"
      ? "Recordatorio"
      : event.contactMethod
        ? CLIENT_CONTACT_METHOD_LABELS[event.contactMethod]
        : "Llamado";
  const team = event.zoomTeam ?? event.calendlyTeam;
  const teamLabel = team && team in CALENDLY_TEAM_LABELS ? CALENDLY_TEAM_LABELS[team] : null;
  const executiveRoleLabel = event.assignedExecutiveName
    ? getStaffRoleLabel({
        realm: "executive",
        executiveKind: event.assignedExecutiveKind,
      })
    : null;

  return (
    <AdminFormModal
      open
      size="md"
      title={event.clientName}
      description={event.kind === "confirmation" ? "Confirmación de reunión" : channelLabel}
      onClose={onClose}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          {event.meetingStatus && (
            <span role="status" className={joinClasses(
              "inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold",
              event.meetingStatus === "REMINDER_SENT" ? "bg-amber-50 text-amber-900" :
                event.clientConfirmedAt || event.manualConfirmedAt ? "bg-emerald-50 text-emerald-800" : "bg-slate-100",
            )}>
              <MeetingStatusIcon status={event.meetingStatus} />
              {event.clientConfirmedAt
                ? `Confirmada por el cliente · ${formatEventTime(event.clientConfirmedAt)} h`
                : event.manualConfirmedAt ? `Confirmada manualmente · ${formatEventTime(event.manualConfirmedAt)} h`
                : STATUS_LABELS[event.meetingStatus]}
            </span>
          )}
          <ClientPipelineStatusBadge status={event.pipelineStatus ?? undefined} />
          {event.zoomBookingId && event.canManageZoom && quickActions.some(a => "zoom" in a && a.zoom === "edit") && (
            <Button size="sm" variant="ghost" className="border border-border sm:ml-auto"
              onClick={() => setChangingStatus(true)}>Cambiar estado</Button>
          )}
        </div>

        <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-x-4 gap-y-3">
          <MeetingDetailField label="Fecha">{formatEventDate(event.startsAt)}</MeetingDetailField>
          <MeetingDetailField label="Hora">{formatEventTime(event.startsAt)} h</MeetingDetailField>
          {event.kind === "reminder" && event.reminderNote?.trim() && (
            <MeetingDetailField label="Gestión" wide>{event.reminderNote.trim()}</MeetingDetailField>
          )}
          {event.kind === "call" && (
            <MeetingDetailField label="Agendado por" wide={!teamLabel}>
              {event.scheduledByName || "Autor sin registrar"}
            </MeetingDetailField>
          )}
          {teamLabel && event.kind !== "reminder" && (
            <MeetingDetailField label={event.zoomTeam ? "Equipo Zoom" : "Equipo Calendly"}>
              {teamLabel}
            </MeetingDetailField>
          )}
          {(event.kind !== "call" || event.assignedExecutiveName) && <MeetingDetailField label="Ejecutivo a cargo" wide>
            {event.assignedExecutiveName && event.assignedExecutiveId ? (
              <button
                type="button"
                onClick={() => onOpenExecutive(event.assignedExecutiveId!)}
                className="text-left font-medium text-primary-dark underline-offset-2 hover:underline"
              >
                {event.assignedExecutiveName}
              </button>
            ) : event.assignedExecutiveName ? (
              <span className="font-medium">{event.assignedExecutiveName}</span>
            ) : (
              <span className="text-muted">Sin ejecutivo asignado</span>
            )}
            {executiveRoleLabel && <span className="block text-xs text-muted">{executiveRoleLabel}</span>}
          </MeetingDetailField>}
        </dl>

        <section className="space-y-3 border-t border-border pt-4">
          <h4 className="text-base font-bold text-primary-dark">Datos del cliente</h4>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
            <MeetingDetailField label="RUT">
              <ClientRutCell rut={event.clientRut} />
            </MeetingDetailField>
            <MeetingDetailField label="Teléfono">
              {event.clientPhone ? (
                <a
                  href={`tel:${event.clientPhone}`}
                  className="font-medium text-primary-dark underline-offset-2 hover:underline"
                >
                  {event.clientPhone}
                </a>
              ) : (
                <span className="text-muted">Sin teléfono</span>
              )}
            </MeetingDetailField>
            <MeetingDetailField label="Correo" wide>
              {event.clientEmail ? (
                <a
                  href={`mailto:${event.clientEmail}`}
                  className="break-all font-medium text-primary-dark underline-offset-2 hover:underline"
                >
                  {event.clientEmail}
                </a>
              ) : (
                <span className="text-muted">Sin correo registrado</span>
              )}
            </MeetingDetailField>
          </dl>
        </section>

        {event.zoomJoinUrl && (
          <a href={event.zoomJoinUrl} target="_blank" rel="noopener noreferrer"
            className="flex items-center gap-2 rounded-lg bg-sky-50 px-3 py-2.5 text-sm font-semibold text-sky-900 hover:bg-sky-100">
            <IconVideo className="size-5" />
            <span className="underline underline-offset-2">Unirse a la videollamada</span>
          </a>
        )}

        {quickActions.length > 0 && (
          <div className="space-y-3 border-t border-border pt-4">
            <h4 className="text-base font-bold text-primary-dark">Gestión rápida</h4>
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              {quickActions.map((action) => (
                <Button
                  key={action.id}
                  className="sm:grow"
                  size="sm"
                  variant={action.variant}
                  onClick={() => {
                    if ("href" in action) onOpenHref(action.href);
                    else if (action.zoom === "copy") void copyLink();
                    else if (action.zoom === "edit") onEditZoom();
                    else setConfirmCancel(true);
                  }}
                >
                  {action.label}
                </Button>
              ))}
            </div>
            {copyState === "copied" && <p role="status" className="text-sm font-semibold text-emerald-700">Link copiado</p>}
            {copyState === "manual" && (
              <label className="block text-sm">
                El navegador bloqueó la copia. Copia el enlace manualmente.
                <input readOnly value={event.zoomJoinUrl ?? ""} onFocus={(e) => e.target.select()}
                  className="mt-1 w-full rounded-lg border border-border p-2" />
              </label>
            )}
          </div>
        )}
      </div>
    </AdminFormModal>
  );
}

function MonthView({
  cursor,
  today,
  events,
  onSelectEvent,
  onOpenDay,
}: {
  cursor: Date;
  today: Date;
  events: CalendarCallEvent[];
  onOpenDay: (day: Date) => void;
  onSelectEvent: (event: CalendarCallEvent) => void;
}) {
  const cells = useMemo(() => buildMonthCells(cursor), [cursor]);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-7 gap-px overflow-hidden rounded-xl border border-border bg-border">
        {WEEKDAY_LABELS.map((label) => (
          <div
            key={label}
            className="bg-surface-hover px-1 py-2 text-center text-[11px] font-semibold uppercase tracking-wide text-muted sm:text-xs"
          >
            {label}
          </div>
        ))}
        {cells.map((cell) => {
          const isToday = isSameDay(cell.date, today);
          const dayEvents = eventsForDay(events, cell.date);
          const visible = dayEvents.slice(0, 2);
          const overflow = dayEvents.length - visible.length;
          return (
            <div
              key={cell.date.toISOString()}
              className={joinClasses(
                "min-h-12 bg-white p-0.5 lg:min-h-[5.5rem] lg:p-2",
                !cell.inCurrentMonth && "bg-bg-layout/70 text-muted/70",
                isToday && "ring-2 ring-inset ring-primary/35",
              )}
            >
              <button type="button" onClick={() => onOpenDay(cell.date)}
                aria-label={`Ver día ${cell.date.toLocaleDateString("es-CL")}, ${dayEvents.length} eventos`}
                className="flex w-full flex-col items-center gap-0.5 rounded-lg py-1 hover:bg-sky-50 lg:mb-1 lg:w-fit lg:py-0">
                <span
                  className={joinClasses(
                    "inline-flex size-7 items-center justify-center rounded-full text-xs font-semibold sm:size-8 sm:text-sm",
                    isToday
                      ? "bg-primary text-primary-foreground"
                      : cell.inCurrentMonth
                        ? "text-foreground"
                        : "text-muted/80",
                  )}
                >
                  {cell.date.getDate()}
                </span>
                {dayEvents.length > 0 ? (
                  <span
                    className={joinClasses(
                      "size-1.5 rounded-full lg:hidden",
                      contactDotClass(dayEvents),
                    )}
                  />
                ) : null}
              </button>
              <div className="hidden space-y-1.5 lg:block">
                {visible.map((event) => (
                  <EventChip
                    key={event.id}
                    event={event}
                    dense
                    onSelect={onSelectEvent}
                  />
                ))}
                {overflow > 0 ? (
                  <button type="button" onClick={() => onOpenDay(cell.date)} className="px-1 text-xs font-semibold text-primary hover:underline">
                    +{overflow} más
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
      {events.length === 0 ? <EmptyBanner /> : null}
    </div>
  );
}

function WeekView({
  cursor,
  today,
  events,
  onSelectEvent,
}: {
  cursor: Date;
  today: Date;
  events: CalendarCallEvent[];
  onSelectEvent: (event: CalendarCallEvent) => void;
}) {
  const days = useMemo(() => buildWeekDays(cursor), [cursor]);
  const hours = [...new Set([...HOUR_SLOTS, ...events.map((event) => Number(formatEventTime(event.startsAt).slice(0, 2)))])].sort((a, b) => a - b);

  return (
    <div className="space-y-3">
      <div className="space-y-4 md:hidden">
        {days.map((day) => {
          const slots = eventsForDay(events, day);
          if (!slots.length) return null;
          return (
            <section key={dayKey(day)} className="space-y-2">
              <h4 className="text-sm font-semibold text-primary-dark first-letter:uppercase">
                {day.toLocaleDateString("es-CL", { weekday: "long", day: "numeric", month: "long" })}
                {isSameDay(day, today) && " · Hoy"}
              </h4>
              {slots.map((event) => <EventChip key={event.id} event={event} onSelect={onSelectEvent} />)}
            </section>
          );
        })}
      </div>
      <div className="hidden overflow-x-auto rounded-xl border border-border md:block">
        <div className="min-w-[52rem]">
          <div className="grid grid-cols-[3.5rem_repeat(7,minmax(0,1fr))] border-b border-border bg-surface-hover">
            <div className="border-r border-border" />
            {days.map((day) => {
              const isToday = isSameDay(day, today);
              const count = eventsForDay(events, day).length;
              return (
                <div
                  key={day.toISOString()}
                  className={joinClasses(
                    "border-r border-border px-2 py-2 text-center last:border-r-0",
                    isToday && "bg-primary/8",
                  )}
                >
                  <p className="text-[11px] font-semibold uppercase text-muted">
                    {WEEKDAY_LABELS[(day.getDay() + 6) % 7]}
                  </p>
                  <p
                    className={joinClasses(
                      "mt-0.5 text-sm font-bold",
                      isToday ? "text-primary-dark" : "text-foreground",
                    )}
                  >
                    {day.getDate()}
                  </p>
                  {count > 0 ? (
                    <p className="mt-0.5 text-[10px] font-medium text-primary-dark">
                      {count} evento{count === 1 ? "" : "s"}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>

          {hours.map((hour) => (
            <div
              key={hour}
              className="grid grid-cols-[3.5rem_repeat(7,minmax(0,1fr))] border-b border-border last:border-b-0"
            >
              <div className="border-r border-border px-1 py-3 text-right text-[10px] font-medium text-muted sm:text-xs">
                {`${String(hour).padStart(2, "0")}:00`}
              </div>
              {days.map((day) => {
                const slotEvents = eventsForHour(events, day, hour);
                return (
                  <div
                    key={`${day.toISOString()}-${hour}`}
                    className="min-h-10 space-y-1 border-r border-border p-1 last:border-r-0"
                  >
                    {slotEvents.map((event) => (
                      <EventChip
                        key={event.id}
                        event={event}
                        dense
                        onSelect={onSelectEvent}
                      />
                    ))}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      {events.length === 0 ? <EmptyBanner /> : null}
    </div>
  );
}

function DayView({
  cursor,
  today,
  events,
  onSelectEvent,
}: {
  cursor: Date;
  today: Date;
  events: CalendarCallEvent[];
  onSelectEvent: (event: CalendarCallEvent) => void;
}) {
  const isToday = isSameDay(cursor, today);
  const dayEvents = eventsForDay(events, cursor);
  const outsideHours = dayEvents.filter((event) => {
    const hour = Number(formatEventTime(event.startsAt).slice(0, 2));
    return hour < 8 || hour > 20;
  });

  return (
    <div className="space-y-3">
      <div
        className={joinClasses(
          "overflow-hidden rounded-xl border border-border bg-white",
          isToday && "ring-1 ring-primary/25",
        )}
      >
        <div className="border-b border-border bg-surface-hover px-4 py-3">
          <p className="text-sm font-semibold text-foreground">
            Franja horaria (8:00 – 20:00)
          </p>
          <p className="mt-1 text-xs text-muted">
            {dayEvents.length === 0
              ? "Sin eventos"
              : `${dayEvents.length} evento${dayEvents.length === 1 ? "" : "s"} en el día`}
          </p>
        </div>
        {outsideHours.length > 0 ? (
          <div className="space-y-1 border-b border-border bg-amber-50/70 px-4 py-2">
            {outsideHours.map((event) => (
              <EventChip
                key={event.id}
                event={event}
                onSelect={onSelectEvent}
              />
            ))}
          </div>
        ) : null}
        <ul className="divide-y divide-border">
          {HOUR_SLOTS.map((hour) => {
            const slotEvents = eventsForHour(events, cursor, hour);
            return (
              <li
                key={hour}
                className="flex min-h-12 items-start gap-3 px-4 py-2.5"
              >
                <span className="w-12 shrink-0 pt-1 text-xs font-medium text-muted">
                  {`${String(hour).padStart(2, "0")}:00`}
                </span>
                {slotEvents.length === 0 ? (
                  <span className="mt-3 h-px flex-1 bg-border/80" />
                ) : (
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    {slotEvents.map((event) => (
                      <EventChip
                        key={event.id}
                        event={event}
                        onSelect={onSelectEvent}
                      />
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      {dayEvents.length === 0 ? <EmptyBanner /> : null}
    </div>
  );
}

function YearView({
  cursor,
  today,
  events,
}: {
  cursor: Date;
  today: Date;
  events: CalendarCallEvent[];
}) {
  const year = cursor.getFullYear();

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 12 }, (_, monthIndex) => {
          const monthDate = new Date(year, monthIndex, 1);
          const cells = buildMonthCells(monthDate);

          return (
            <div
              key={monthIndex}
              className={joinClasses(ui.surfaceCard, "p-3")}
            >
              <p className="mb-2 text-sm font-semibold text-primary-dark">
                {capitalizeMonth(monthDate)}
              </p>
              <div className="grid grid-cols-7 gap-0.5">
                {WEEKDAY_LABELS.map((label) => (
                  <div
                    key={`${monthIndex}-${label}`}
                    className="py-0.5 text-center text-[9px] font-semibold uppercase text-muted"
                  >
                    {label.charAt(0)}
                  </div>
                ))}
                {cells.map((cell) => {
                  const isToday = isSameDay(cell.date, today);
                  const dayEvents = eventsForDay(events, cell.date);
                  const hasEvent = dayEvents.length > 0;
                  return (
                    <div
                      key={cell.date.toISOString()}
                      title={
                        hasEvent
                          ? dayEvents.map((event) => event.title).join(" · ")
                          : undefined
                      }
                      className={joinClasses(
                        "relative flex aspect-square items-center justify-center rounded text-[10px]",
                        cell.inCurrentMonth
                          ? "text-foreground"
                          : "text-muted/50",
                        isToday &&
                          "bg-primary font-semibold text-primary-foreground",
                        hasEvent &&
                          !isToday &&
                          "font-semibold text-primary-dark",
                      )}
                    >
                      {cell.date.getDate()}
                      {hasEvent ? (
                        <span
                          className={joinClasses(
                            "absolute bottom-0.5 left-1/2 size-1 -translate-x-1/2 rounded-full",
                            contactDotClass(dayEvents, isToday),
                          )}
                        />
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      {events.length === 0 ? <EmptyBanner /> : null}
    </div>
  );
}

export function ExecutiveCalendarPanel({ onNotify }: {
  onNotify: (message: string, tone?: ExecutiveToastTone) => void;
}) {
  const [editingZoom, setEditingZoom] = useState(false);
  const router = useRouter();
  const { isAdmin, executiveKind, user } = useStaffSession();
  const [view, setView] = useState<CalendarView>("week");
  const [cursor, setCursor] = useState(() => calendarCursor(new Date()));
  const [selection, setSelectedEvent] = useState<CalendarCallEvent | null>(
    null,
  );
  const today = useMemo(() => calendarCursor(new Date()), []);

  const range = useMemo(() => getVisibleRange(view, cursor), [view, cursor]);
  const rangeKey = useMemo(
    () => ({
      includeHistory: true,
      from: meetingDayStart(dayKey(range.from)).toISOString(),
      to: meetingDayStart(dayKey(range.to)).toISOString(),
    }),
    [range],
  );

  const eventsQuery = useExecutiveCalendarQuery(rangeKey);
  const [executive, setExecutive] = useState<CalendarExecutive | null>(null);
  const [activity, setActivity] = useState<CalendarActivity | "">("");
  const [status, setStatus] = useState<CalendarMeetingStatus | "">("");
  const { visible: events, executives, selectedValue } = useMemo(
    () => filterCalendarEvents(eventsQuery.data ?? [], executive, status, activity),
    [eventsQuery.data, executive, status, activity],
  );
  // The same client can have a new reservation. Follow the original booking
  // across calendar refreshes, keeping the editor's expected start unchanged.
  const selectedEvent = selection?.zoomBookingId && !editingZoom
    ? eventsQuery.data?.find(event => event.zoomBookingId === selection.zoomBookingId ||
        event.id === `zoom:${selection.zoomBookingId}`) ?? null
    : selection;

  const selectedQuickActions = useMemo(() => {
    if (!selectedEvent) return [];
    const sessionUserId = user?.id ?? null;
    const isTrackingOnly =
      Boolean(sessionUserId) &&
      !isAdmin &&
      isTrackingOnlyForExecutive(
        {
          assignedExecutiveId: selectedEvent.assignedExecutiveId,
          trackingExecutiveId: selectedEvent.trackingExecutiveId,
        },
        sessionUserId!,
      );
    return buildCalendarQuickActions({
      event: selectedEvent,
      executiveKind,
      isAdmin,
      isTrackingOnly,
    });
  }, [selectedEvent, executiveKind, isAdmin, user?.id]);

  const periodTitle = useMemo(
    () => formatPeriodTitle(view, cursor),
    [view, cursor],
  );

  const loading = eventsQuery.isLoading && !eventsQuery.data;
  const isFetching = eventsQuery.isFetching;
  const loadError =
    eventsQuery.isError
      ? eventsQuery.error instanceof Error
        ? eventsQuery.error.message
        : "No se pudieron cargar los llamados."
      : null;

  function openHref(href: string) {
    setSelectedEvent(null);
    openStaffClient(href, "calendario");
  }

  function openExecutiveFicha(executiveId: string) {
    setSelectedEvent(null);
    router.push(staffExecutiveHref(executiveId));
  }

  return (
    <AdminPanel>
      <div className={joinClasses(ui.surfaceCard, "@container space-y-3 p-3 sm:p-4")}>
        <div role="group" aria-label="Herramientas del calendario"
          className="relative flex flex-wrap items-center gap-2 @min-[56rem]:flex-nowrap @min-[80rem]:gap-3">
          <div className="flex w-full items-center gap-2 @min-[45rem]:w-auto @min-[80rem]:gap-3">
            <div className="inline-flex shrink-0 items-center divide-x divide-border overflow-hidden rounded-lg border border-border">
              {([-1, 0, 1] as const).map((step) => {
                const label = step === 0 ? "Ir a hoy" : step < 0 ? "Periodo anterior" : "Periodo siguiente";
                return (
                  <button key={step} type="button" aria-label={label} title={label}
                    onClick={() => setCursor(current => step === 0 ? calendarCursor(new Date()) : shiftCursor(view, current, step))}
                    className="inline-flex h-11 min-w-9 items-center justify-center px-2 text-sm font-semibold text-primary-dark transition hover:bg-surface-hover focus-visible:outline-offset-[-3px] @min-[56rem]:h-9">
                    {step === 0 ? "Hoy" : (
                      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                        strokeLinecap="round" strokeLinejoin="round" className="size-4">
                        <path d={step < 0 ? "M15 18l-6-6 6-6" : "M9 6l6 6-6 6"} />
                      </svg>
                    )}
                  </button>
                );
              })}
            </div>
            <h2 aria-live="polite" aria-atomic="true" title="Reuniones y llamados en hora de Chile"
              className="text-sm font-bold text-primary-dark @min-[26rem]:text-base @min-[56rem]:whitespace-nowrap @min-[75rem]:text-sm @min-[80rem]:text-base @min-[94rem]:text-lg">
              <span className="sr-only">Calendario en hora de Chile · </span>{periodTitle}
            </h2>
          </div>

          <div role="tablist" aria-label="Vista del calendario"
            className="flex items-center rounded-lg bg-slate-100 p-1 @min-[45rem]:ml-auto">
            {VIEW_OPTIONS.map((option) => (
              <button key={option.value} type="button" role="tab" aria-selected={view === option.value}
                onClick={() => setView(option.value)}
                className={joinClasses(
                  "h-10 rounded-md px-1 text-xs font-semibold transition @min-[19rem]:px-2 @min-[26rem]:text-sm @min-[56rem]:h-8 @min-[75rem]:px-1.5 @min-[94rem]:px-3",
                  view === option.value
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-foreground hover:bg-white",
                )}>
                {option.label}
              </button>
            ))}
          </div>

          <div className="order-last grid w-full min-w-0 grid-cols-2 gap-2 @min-[23rem]:grid-cols-3 @min-[56rem]:order-none @min-[56rem]:ml-auto @min-[56rem]:w-auto @min-[56rem]:max-w-[30rem] @min-[56rem]:flex-1">
            <select
              aria-label="Filtrar por ejecutivo"
              title={executive?.label ?? "Todos los ejecutivos"}
              className={calendarFilterStyle(Boolean(executive))}
              value={selectedValue}
              onChange={e => setExecutive(executives.find(option => option.value === e.target.value) ?? null)}
            >
              <option value="">{executive ? "Todos los ejecutivos" : "Ejecutivo"}</option>
              {executives.map(option => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
            <select
              aria-label="Filtrar por estado de reunión"
              title={status ? STATUS_LABELS[status] : "Todos los estados"}
              className={calendarFilterStyle(Boolean(status))}
              value={status}
              onChange={e => setStatus(e.target.value as CalendarMeetingStatus | "")}
            >
              <option value="">{status ? "Todos los estados" : "Estado"}</option>
              {Object.entries(STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>{value === "CONFIRMED" ? "Confirmada" : label}</option>
              ))}
            </select>
            <select
              aria-label="Filtrar por tipo de actividad"
              title={activity ? ACTIVITY_LABELS[activity] : "Todas las actividades"}
              className={joinClasses(calendarFilterStyle(Boolean(activity)), "col-span-2 @min-[23rem]:col-span-1")}
              value={activity}
              onChange={e => setActivity(e.target.value as CalendarActivity | "")}
            >
              <option value="">{activity ? "Todas las actividades" : "Actividad"}</option>
              {Object.entries(ACTIVITY_LABELS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </div>
          <div className="ml-auto hidden @min-[83rem]:block">
            <CalendarLegend />
          </div>
          <details className="group ml-auto @min-[83rem]:hidden">
            <summary title="Leyenda del calendario" aria-label="Leyenda del calendario"
              className="flex size-11 cursor-pointer list-none items-center justify-center gap-1.5 rounded-lg text-sm font-semibold text-primary-dark hover:bg-surface-hover group-open:bg-sky-50 @min-[26rem]:w-auto @min-[26rem]:px-2 [&::-webkit-details-marker]:hidden">
              <IconInfo className="size-5" />
              <span className="hidden @min-[26rem]:inline @min-[56rem]:hidden @min-[63rem]:inline">Leyenda</span>
            </summary>
            <div className="absolute right-0 top-full z-30 mt-2 w-full max-w-sm space-y-3 rounded-lg border border-border bg-white p-4 shadow-lg">
              <p className="text-sm font-semibold">Reuniones y llamados en hora de Chile</p>
              <CalendarLegend />
            </div>
          </details>
          <AdminRefreshButton iconOnly loading={isFetching} onClick={() => void eventsQuery.refetch()} />
          <span role="status" className="sr-only">{loading ? "Cargando eventos…" : isFetching ? "Actualizando…" : ""}</span>
        </div>

        {loadError ? (
          <p className="rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-danger">
            {loadError}
          </p>
        ) : null}

        {view === "month" ? (
          <MonthView
            onOpenDay={(day) => { setCursor(day); setView("day"); }}
            cursor={cursor}
            today={today}
            events={events}
            onSelectEvent={setSelectedEvent}
          />
        ) : null}
        {view === "week" ? (
          <WeekView
            cursor={cursor}
            today={today}
            events={events}
            onSelectEvent={setSelectedEvent}
          />
        ) : null}
        {view === "day" ? (
          <DayView
            cursor={cursor}
            today={today}
            events={events}
            onSelectEvent={setSelectedEvent}
          />
        ) : null}
        {view === "year" ? (
          <YearView cursor={cursor} today={today} events={events} />
        ) : null}
      </div>

      {editingZoom && selectedEvent ? (
        <CalendarZoomEditor key={selectedEvent.zoomBookingId} event={selectedEvent}
          onBack={() => setEditingZoom(false)}
          onSaved={(date, message, warning) => {
            setEditingZoom(false);
            setSelectedEvent(null);
            setCursor(calendarCursor(date));
            onNotify(message, warning ? "warning" : "success");
          }}
        />
      ) : selectedEvent && <MeetingDetailModal
        key={JSON.stringify([selectedEvent.id, selectedEvent.startsAt, selectedEvent.clientEmail])}
        event={selectedEvent}
        onEditZoom={() => {
          setSelectedEvent(selectedEvent);
          setEditingZoom(true);
        }}
        onStatusSaved={(message) => {
          setSelectedEvent(null);
          onNotify(message, "success");
        }}
        onCanceled={(status) => {
          setSelectedEvent(null);
          onNotify(zoomNoticeMessage("Reunión de Zoom cancelada.", status), status === "failed" ? "warning" : "success");
        }}
        onClose={() => setSelectedEvent(null)}
        onOpenHref={openHref}
        onOpenExecutive={openExecutiveFicha}
        quickActions={selectedQuickActions}
      />}
    </AdminPanel>
  );
}
