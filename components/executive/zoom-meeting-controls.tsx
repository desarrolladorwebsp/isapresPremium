"use client";

import { ZoomNotificationChoice, ZoomInviteHint } from "./zoom-notification-choice";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { CALENDLY_TEAM_LABELS, isCalendlyTeamId, type CalendlyTeamId } from "@/lib/calendly/labels";
import type { ZoomMeetingOptions } from "@/types/zoom-meeting";

export function ZoomMeetingControls({ options, team, busy, redirect, clientEmail, notifyEdit, setNotifyEdit, onSelect, onRefresh, onCancel }: {
  options: ZoomMeetingOptions;
  team: CalendlyTeamId | "";
  busy: boolean;
  redirect: boolean;
  onSelect: (team: CalendlyTeamId | "") => void;
  onRefresh: () => void;
  clientEmail?: string | null;
  notifyEdit: boolean;
  setNotifyEdit: (value: boolean) => void;
  onCancel: (notify: boolean) => void;
}) {
  const [confirmCancel, setConfirmCancel] = useState(false);
  const { meeting } = options;
  const [notify, setNotify] = useState(false);

  return (
    <section aria-label="Reunión Zoom" className="space-y-3 rounded-lg border border-border bg-bg-layout/40 p-3">
      {options.legacyPending ? (
        <p className="text-sm text-muted">La reunión vigente se agendó con Calendly. Gestiona esa reserva desde su enlace original.</p>
      ) : meeting ? (
        <>
          <p className="text-sm font-semibold">{CALENDLY_TEAM_LABELS[meeting.team]}</p>
          <p className="text-sm text-muted">{new Intl.DateTimeFormat("es-CL", {
            timeZone: "America/Santiago", dateStyle: "medium", timeStyle: "short",
          }).format(new Date(meeting.startsAt))} · hora de Chile</p>
          {meeting.status === "CREATING" ? (
            <p role="status" className="text-sm text-muted">
              {meeting.pendingRedirect
                ? "Reserva pendiente de confirmar. Retoma la derivación con el mismo ejecutivo y horario."
                : "Reserva pendiente de confirmar. Consulta Zoom antes de agendar otra reunión."}
            </p>
          ) : meeting.joinUrl ? (
            <a className="block break-all text-sm font-medium text-primary underline" href={meeting.joinUrl} target="_blank" rel="noreferrer">
              Abrir enlace de Zoom
            </a>
          ) : null}
          {!redirect && !meeting.pendingRedirect && (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="ghost" disabled={busy} onClick={onRefresh}>Consultar en Zoom</Button>
              {meeting.status === "SCHEDULED" && (
                <Button type="button" variant="ghost" disabled={busy} onClick={() => setConfirmCancel(true)}>Cancelar reunión</Button>
              )}
            </div>
          )}
          {!confirmCancel && !redirect && meeting.status === "SCHEDULED" && (
            <ZoomNotificationChoice email={clientEmail} notify={notifyEdit} onChange={setNotifyEdit} disabled={busy} />
          )}
          {confirmCancel && (
            <div className="space-y-2" role="group" aria-label="Confirmación de cancelación">
              <p className="text-sm">¿Cancelar esta reunión en Zoom? Quedará en el historial como cancelada.</p>
              <ZoomNotificationChoice email={clientEmail} notify={notify} onChange={setNotify} disabled={busy} />
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="ghost" disabled={busy} onClick={() => { setNotify(false); setConfirmCancel(false); }}>Conservar reunión</Button>
                <Button type="button" disabled={busy} onClick={() => onCancel(notify)}>Confirmar cancelación</Button>
              </div>
            </div>
          )}
        </>
      ) : (
        <label className="block space-y-1.5 text-sm font-medium">
          <span>Equipo Zoom</span>
          <ZoomInviteHint email={clientEmail} />
          <Select
            options={options.teams.map((option) => ({
              value: option.id, label: option.ready ? option.label : `${option.label} · conexión pendiente`,
            }))}
            placeholder="Selecciona un equipo…"
            value={team}
            disabled={busy}
            onChange={(event) => onSelect(isCalendlyTeamId(event.target.value) ? event.target.value : "")}
          />
          {team && !options.teams.some((option) => option.id === team && option.ready) && (
            <span role="status" className="block text-xs text-muted">Falta conectar la cuenta Zoom de este equipo.</span>
          )}
        </label>
      )}
    </section>
  );
}
