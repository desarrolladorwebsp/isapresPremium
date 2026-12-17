"use client";

import { useState, type FormEvent } from "react";
import { CalendarDays, Download } from "lucide-react";
import { AdminFormModal } from "@/components/admin/admin-data-table";
import { Button } from "@/components/ui/button";
import { santiagoDateKey } from "@/lib/client-pipeline/agenda-urgency";

export function DailyMeetingsExport() {
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function download(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!day || busy) return;
    setMessage("");
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/meetings/export?date=${encodeURIComponent(day)}`, { cache: "no-store" });
      if (response.status === 204) {
        setMessage("No hay reuniones de Zoom ni de WhatsApp para esta fecha.");
        return;
      }
      if (!response.ok || !response.headers.get("content-type")?.includes("application/pdf")) {
        const error = await response.json().catch(() => null);
        setMessage(error?.error || "No se pudo descargar el archivo. Revisa tu sesión e inténtalo de nuevo.");
        return;
      }
      const link = document.createElement("a");
      link.href = URL.createObjectURL(await response.blob());
      link.download = `reuniones-${day}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
      setOpen(false);
    } catch {
      setMessage("No se pudo descargar el archivo. Revisa tu conexión e inténtalo de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="daily-meetings-title" className="flex flex-col gap-3 rounded-xl border border-border bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-sky-50 text-sky-700">
          <CalendarDays aria-hidden className="size-5" />
        </span>
        <div>
          <h2 id="daily-meetings-title" className="text-sm font-bold text-primary-dark">Reuniones del día</h2>
          <p className="text-xs text-muted">Zoom y WhatsApp de todos los ejecutivos</p>
        </div>
      </div>
      <Button className="gap-2" aria-haspopup="dialog" onClick={() => {
        setDay(santiagoDateKey(new Date()) ?? "");
        setMessage("");
        setOpen(true);
      }}>
        <Download aria-hidden className="size-4" /> Descargar reuniones
      </Button>
      <AdminFormModal open={open} size="md" title="Descargar reuniones"
        onClose={() => { if (!busy) setOpen(false); }}>
        <form onSubmit={download} className="space-y-4 text-sm text-primary-dark">
          <label className="block font-semibold">
            Fecha de las reuniones (hora de Chile)
            <input type="date" required min="1900-01-01" max="9999-12-30" value={day} disabled={busy}
              onChange={e => { setDay(e.target.value); setMessage(""); }}
              className="mt-2 block h-11 w-full min-w-0 rounded-lg border border-border bg-white px-3 font-normal" />
          </label>
          <p className="text-slate-600">El PDF reúne las citas de todos los ejecutivos por hora. Cada tarjeta muestra el cliente, el ejecutivo y el plan de interés.</p>
          {message && <p role="status" className="rounded-lg bg-amber-50 p-3 text-amber-900">{message}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>Cancelar</Button>
            <Button type="submit" className="gap-2" disabled={busy || !day}>
              <Download aria-hidden className="size-4" />{busy ? "Preparando…" : "Descargar PDF"}
            </Button>
          </div>
        </form>
      </AdminFormModal>
    </section>
  );
}
