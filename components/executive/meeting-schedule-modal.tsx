"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { ZoomInviteHint } from "./zoom-notification-choice";
import { fetchZoomAvailability } from "@/lib/api/admin-client";
import { CALENDLY_TEAM_LABELS, type CalendlyTeamId } from "@/lib/calendly/labels";
import { santiagoDateKey } from "@/lib/client-pipeline/agenda-urgency";
import { executiveKeys } from "@/lib/query/executive-keys";
import { joinClasses } from "@/lib/utils";
import { endOfMeeting, meetingInstant, meetingTime, ZOOM_MEETING_DURATION_MINUTES } from "@/lib/zoom/schedule";
import { CLIENT_CONTACT_METHOD_OPTIONS, type ClientContactMethod } from "@/types/client-pipeline";
import type { UserRecord } from "@/types/user";
import type { ZoomMeetingOptions } from "@/types/zoom-meeting";
import { IconCalendar, IconClock, IconVideo, IconWhatsApp } from "./executive-icons";
import { MeetingDayAgenda } from "./meeting-day-agenda";

type Props = {
  client: Pick<UserRecord, "id" | "fullName" | "assignedExecutiveName" | "nextCallAt"> & { email?: string | null };
  scheduledByName?: string | null;
  saveDisabled?: boolean;
  errorMessage?: string;
  busy: boolean;
  zoomOnly: boolean;
  channel: ClientContactMethod | "";
  setChannel: (channel: ClientContactMethod) => void;
  local: string;
  setLocal: (local: string) => void;
  note: string;
  setNote: (note: string) => void;
  options?: ZoomMeetingOptions;
  team: CalendlyTeamId | "";
  setTeam: (team: CalendlyTeamId | "") => void;
  zoomControls: ReactNode;
  onCancel: () => void;
  onSave: () => void;
};

const field = "mt-1.5 block h-11 min-w-0 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-base font-normal outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 sm:text-sm";

export function MeetingScheduleModal({
  client, scheduledByName, saveDisabled, errorMessage, busy, zoomOnly, channel, setChannel, local, setLocal, note, setNote,
  options, team, setTeam, zoomControls, onCancel, onSave,
}: Props) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const today = santiagoDateKey(new Date(now))!;
  const [date, time = ""] = (local || today).split("T");
  const day = date && date.length === 10 && meetingInstant(date + "T12:00") ? date : today;
  const start = meetingInstant(local);
  const editing = Boolean(client.nextCallAt);
  const zoom = zoomOnly || channel === "ZOOM";
  const direct = zoom && options?.enabled;
  const selected = options?.meeting?.team || team;
  const teamName = selected ? CALENDLY_TEAM_LABELS[selected] : "";
  const needsTeam = direct && !options.meeting && !options.legacyPending;
  const invalidTime = Boolean(time && date && (!start || +start <= now));
  const check = Boolean(direct && start && !invalidTime && !options.legacyPending);
  const at = start?.toISOString() ?? "";
  const availability = useQuery({
    queryKey: [...executiveKeys.calendarRoot(), "zoom-availability", client.id, options?.meeting?.id, at],
    queryFn: ({ signal }) => fetchZoomAvailability(client.id, at, signal),
    enabled: check, retry: false, refetchInterval: 30_000, staleTime: 0,
  });
  const occupied = check && !availability.isError ? availability.data?.busyTeams : undefined;
  const ready = selected && options?.teams.some((item) => item.id === selected && item.ready);
  const taken = selected && occupied?.includes(selected);
  const free = Boolean(ready && occupied && !taken);
  const locked = Boolean(options?.enabled && (options.meeting || options.legacyPending));
  const canSave = !busy && !saveDisabled && start && !invalidTime && (zoom || channel) &&
    (!zoom || (options && (!direct || (free && options.meeting?.status !== "CREATING"))));
  const title = editing ? "Editar reunión" : "Agendar reunión";
  const setDay = (value: string) => setLocal(value + "T" + time);

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-[#041632]/45 backdrop-blur-[2px] sm:items-center sm:p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="meeting-schedule-title"
        className="flex max-h-[96dvh] w-full max-w-5xl flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white text-primary-dark shadow-2xl sm:rounded-2xl">
        <header className="flex shrink-0 items-center gap-3 bg-[color:var(--dash-navy,#092558)] px-4 py-3 text-white sm:px-6">
          <IconCalendar className="size-6 shrink-0 text-cyan-300" />
          <div className="min-w-0 flex-1 sm:flex sm:items-center">
            <h2 id="meeting-schedule-title" className="shrink-0 text-lg font-bold">{title}</h2>
            <p className="truncate text-sm text-white/90 sm:ml-4 sm:border-l sm:border-white/40 sm:pl-4 sm:text-base" title={client.fullName}>{client.fullName}</p>
          </div>
          <button type="button" disabled={busy} aria-label="Cerrar" onClick={onCancel}
            className="grid size-10 place-items-center rounded-lg text-3xl hover:bg-white/10">×</button>
        </header>
        <div className="relative min-h-0 overflow-y-auto overscroll-contain">
          <fieldset disabled={busy} className="grid min-w-0 grid-cols-1 border-0 p-0 md:grid-cols-[47%_53%]">
            <div className="min-w-0 space-y-4 p-4 text-sm font-semibold sm:space-y-5 sm:p-6">
              <h3 className="text-lg font-bold">Datos de la reunión</h3>
              {zoomOnly ? <p className="flex items-center gap-2 text-blue-700"><IconVideo /> Zoom</p> : (
                <div role="radiogroup" aria-label="Canal de la reunión" className="grid grid-cols-2 rounded-xl border border-slate-300 bg-slate-50 p-1">
                  {CLIENT_CONTACT_METHOD_OPTIONS.map(({ value, label }) => (
                    <label key={value} className={joinClasses(
                      "flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-lg focus-within:ring-2 focus-within:ring-blue-300",
                      channel === value ? value === "ZOOM" ? "bg-blue-600 text-white" : "bg-emerald-700 text-white" : "hover:bg-white",
                      value === "WHATSAPP" && locked && "cursor-not-allowed opacity-50",
                    )}>
                      <input type="radio" name="meeting-channel" className="sr-only" checked={channel === value}
                        disabled={value === "WHATSAPP" && locked} onChange={() => setChannel(value)} />
                      {value === "ZOOM" ? <IconVideo className="size-5" /> : <IconWhatsApp className="size-5" />}
                      {label}
                    </label>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-[1.15fr_1fr] gap-2 sm:gap-3">
                <label className="min-w-0">Fecha *
                  <input type="date" required className={field} value={date} onChange={(event) => setDay(event.target.value)} />
                </label>
                <label className="min-w-0">Hora de inicio *
                  <input type="time" required className={field} value={time} onChange={(event) => setLocal(date + "T" + event.target.value)} />
                </label>
              </div>
              {invalidTime && <p role="alert" className="text-xs text-red-700">Elige una fecha y hora futura válida en Chile.</p>}
              {zoom && (needsTeam ? (
                <div className="flex flex-wrap items-end gap-2">
                  <label className="min-w-0 flex-1 basis-40">Equipo de Zoom *
                    <select className={field} value={selected} required onChange={(event) => setTeam(event.target.value as CalendlyTeamId)}>
                      <option value="" disabled>Selecciona un equipo…</option>
                      {options.teams.map((item) => (
                        <option key={item.id} value={item.id} disabled={!item.ready}>
                          {item.label}{!item.ready ? " · Sin conexión" : occupied?.includes(item.id) ? " · Ocupado" : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                  {free && <span className="mb-1 rounded-lg bg-green-100 px-3 py-2 text-sm text-green-800">✓ Disponible</span>}
                </div>
              ) : zoomControls)}
              {needsTeam && <ZoomInviteHint email={client.email} />}
              {locked && !zoomOnly && <p className="text-xs font-normal text-slate-600">Para pasar a WhatsApp, cancela primero la reserva de Zoom.</p>}
              {check && availability.isError ? (
                <p role="alert" className="text-sm text-red-700">No se pudo verificar la disponibilidad. <button type="button" className="underline" onClick={() => void availability.refetch()}>Reintentar</button></p>
              ) : taken ? (
                <p role="alert" className="text-sm text-red-700">{teamName} ocupado. {editing && options?.meeting ? "Elige otro horario." : "Elige otro equipo u horario."}</p>
              ) : check && !occupied ? <p role="status" className="text-xs">Consultando disponibilidad…</p> : null}
              <label className="block">Nota (opcional)
                <textarea value={note} maxLength={1000} rows={2} onChange={(event) => setNote(event.target.value)}
                  placeholder="Agregar una nota interna" className={joinClasses(field, "min-h-20 resize-y py-2.5")} />
              </label>
            </div>
            <MeetingDayAgenda day={day} clientId={client.id} onDayChange={setDay} availability={free ? teamName : undefined}
              preview={start ? {
                id: "preview", name: client.fullName, executive: scheduledByName ?? client.assignedExecutiveName, start: +start, preview: true,
                channel: zoom ? "ZOOM" : "WHATSAPP", team: zoom && selected ? selected : null,
              } : undefined} />
          </fieldset>
        </div>
        {errorMessage && <p role="alert" className="bg-red-50 px-5 py-2 text-sm text-red-800">{errorMessage}</p>}
        <footer className="relative flex shrink-0 bg-white flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-3 sm:px-6 sm:py-4">
          <div aria-live="polite" className="mr-auto flex w-full items-center gap-2 text-sm font-semibold tabular-nums sm:w-auto sm:text-base">
            <IconClock className="size-5" />
            {start && `${meetingTime(start)} – ${meetingTime(endOfMeeting(start))} · `}
            {ZOOM_MEETING_DURATION_MINUTES} min
          </div>
          <Button className="max-sm:px-2!" variant="ghost" disabled={busy} onClick={onCancel}>Cancelar</Button>
          <Button className="max-sm:px-3!" variant="success" disabled={!canSave} onClick={onSave}>{busy ? "Guardando…" : editing ? "Guardar cambios" : title}</Button>
        </footer>
      </div>
    </div>
  );
}
