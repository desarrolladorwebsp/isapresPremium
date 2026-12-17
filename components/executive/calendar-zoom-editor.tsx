"use client";

import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AdminFormModal } from "@/components/admin/admin-data-table";
import { Button } from "@/components/ui/button";
import { fetchZoomMeetingOptions, manageZoomMeeting } from "@/lib/api/admin-client";
import { CALENDLY_TEAM_LABELS } from "@/lib/calendly/labels";
import { syncClientMutationCache } from "@/lib/query/executive-cache";
import { executiveKeys } from "@/lib/query/executive-keys";
import { zoomNoticeMessage } from "./zoom-notification-choice";
import { meetingNotificationAddress } from "@/lib/zoom/notification-address";
import { meetingInstant, meetingLocalValue } from "@/lib/zoom/schedule";
import type { CalendarCallEvent } from "@/types/calendar";
import { MeetingScheduleModal } from "./meeting-schedule-modal";

const dateTime = new Intl.DateTimeFormat("es-CL", {
  timeZone: "America/Santiago", dateStyle: "long", timeStyle: "short", hourCycle: "h23",
});

export function CalendarZoomEditor({ event, onBack, onSaved }: {
  event: CalendarCallEvent;
  onBack: () => void;
  onSaved: (start: Date, message: string, warning: boolean) => void;
}) {
  const cache = useQueryClient();
  const [local, setLocal] = useState(() => meetingLocalValue(event.startsAt));
  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [notify, setNotify] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const query = useQuery({
    queryKey: [...executiveKeys.calendarRoot(), "edit-zoom", event.clientId, event.zoomBookingId, event.startsAt],
    queryFn: () => fetchZoomMeetingOptions(event.clientId),
    retry: false, staleTime: 0,
  });
  const meeting = query.data?.meeting;
  const current = meeting && meeting.status === "SCHEDULED" && meeting.id === event.zoomBookingId &&
    meeting.startsAt === event.startsAt;
  const start = meetingInstant(local);
  const email = meetingNotificationAddress(event.clientEmail);
  const changed = local !== meetingLocalValue(event.startsAt);
  const unavailable = query.isError ? "No se pudo consultar la reunión. Vuelve a abrirla desde el calendario."
    : !query.isLoading && !current ? "Esta reunión cambió. Actualiza el calendario antes de editarla." : "";

  async function save() {
    if (!current || !start || !changed || submitting.current || unavailable) return;
    submitting.current = true;
    setBusy(true);
    try {
      const result = await manageZoomMeeting(event.clientId, {
        action: "reschedule", meetingId: meeting.id, expectedStart: event.startsAt,
        startsAt: start.toISOString(), note: note.trim(), notifyClient: notify && Boolean(email),
        expectedEmail: notify && email ? email : undefined,
      });
      syncClientMutationCache(cache, result.client);
      const failed = result.emailStatus === "failed" || result.emailStatus === "invalid";
      const message = zoomNoticeMessage("Reunión actualizada.", result.emailStatus);
      onSaved(result.meeting ? new Date(result.meeting.startsAt) : start, message, failed);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo actualizar la reunión.");
      setConfirming(false);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  if (confirming && start && current && !unavailable) {
    return (
      <AdminFormModal open title="Confirmar cambio de horario" description={event.clientName}
        size="md" onClose={() => { if (!busy) setConfirming(false); }}>
        <div className="space-y-5 text-sm text-primary-dark">
          <div className="space-y-3 rounded-xl border border-border bg-slate-50 p-4">
            <p className="font-semibold">Zoom · {CALENDLY_TEAM_LABELS[meeting.team]} · Hora de Chile</p>
            <p className="text-muted">Antes · {dateTime.format(new Date(event.startsAt))}</p>
            <p className="font-bold">Nuevo horario · {dateTime.format(start)}</p>
          </div>
          <fieldset disabled={busy} className="min-w-0 space-y-2">
            <legend className="mb-2 font-semibold">¿Quieres avisar al cliente por correo?</legend>
            {email ? <>
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border p-3">
                <input type="radio" name="notify-client" checked={notify} onChange={() => setNotify(true)} />
                <span className="break-all">Sí, avisar a {email}</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border p-3">
                <input type="radio" name="notify-client" checked={!notify} onChange={() => setNotify(false)} />
                No enviar correo
              </label>
            </> : <p className="text-muted">La ficha no tiene un correo válido. El cambio se guardará sin enviar aviso.</p>}
          </fieldset>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>Volver a editar</Button>
            <Button type="button" variant="success" disabled={busy} onClick={() => void save()}>
              {busy ? "Guardando…" : notify ? "Confirmar y enviar correo" : "Confirmar cambio"}
            </Button>
          </div>
        </div>
      </AdminFormModal>
    );
  }

  return (
    <MeetingScheduleModal
      client={{ id: event.clientId, fullName: event.clientName, nextCallAt: event.startsAt, assignedExecutiveName: event.assignedExecutiveName }}
      scheduledByName={event.scheduledByName} busy={busy} zoomOnly channel="ZOOM" setChannel={() => {}}
      local={local} setLocal={(value) => { setLocal(value); setError(""); }}
      note={note} setNote={setNote} team={event.zoomTeam ?? ""} setTeam={() => {}}
      options={current ? query.data : undefined}
      zoomControls={<p className="rounded-lg bg-sky-50 p-3">{query.isLoading ? "Consultando Zoom…" :
        event.zoomTeam && CALENDLY_TEAM_LABELS[event.zoomTeam]}</p>}
      saveDisabled={!current || !changed || Boolean(unavailable) || query.isFetching}
      errorMessage={unavailable || error} onCancel={onBack}
      onSave={() => { setNotify(false); setConfirming(true); }}
    />
  );
}
