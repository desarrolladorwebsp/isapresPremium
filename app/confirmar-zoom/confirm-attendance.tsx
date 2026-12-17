"use client";

import { useState } from "react";
import { meetingTime } from "@/lib/zoom/schedule";

const messages = {
  ready: ["¿Asistirás a tu reunión de Zoom?", "Confirma tu asistencia para avisarle a tu ejecutivo."],
  sending: ["Un momento", "Estamos registrando tu confirmación."],
  confirmed: ["¡Asistencia confirmada!", "Para unirte, usa el enlace de Zoom que recibiste por correo."],
  expired: ["Este enlace ya no está vigente", "Revisa el último correo de tu reunión o contacta a tu ejecutivo."],
  retry: ["No pudimos confirmar tu asistencia", "Inténtalo de nuevo o contacta a tu ejecutivo."],
};

export function ConfirmAttendance() {
  const [state, setState] = useState<keyof typeof messages>("ready");
  const [startsAt, setStartsAt] = useState<Date | null>(null);

  async function confirm() {
    const token = window.location.hash.slice(1);
    if (!token) return setState("expired");
    setState("sending");
    try {
      const response = await fetch("/api/zoom/confirmar", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }), credentials: "omit",
      });
      if (!response.ok) return setState([400, 410].includes(response.status) ? "expired" : "retry");
      const result = await response.json();
      const start = new Date(result.startsAt);
      if (!result.confirmed || typeof result.startsAt !== "string" || !Number.isFinite(start.getTime())) {
        return setState("retry");
      }
      setStartsAt(start);
      setState("confirmed");
    } catch {
      setState("retry");
    }
  }

  return (
    <div aria-live="polite">
      <h1 className="text-2xl font-bold">{messages[state][0]}</h1>
      {state === "confirmed" && startsAt && (
        <div className="my-5 rounded-xl bg-[#e8f5f2] px-4 py-4">
          <p className="font-medium">Tu reunión de Zoom comienza a las</p>
          <time dateTime={startsAt.toISOString()} className="mt-1 block text-3xl font-bold tabular-nums">
            {meetingTime(startsAt)} h
          </time>
          <p className="mt-1 text-sm">Hora de Chile</p>
        </div>
      )}
      <p className="mt-3 leading-6">{messages[state][1]}</p>
      {(state === "ready" || state === "retry") && (
        <button type="button" onClick={confirm} className="mt-7 w-full rounded-full bg-[#087676] px-5 py-3 font-semibold text-white hover:bg-[#154B56]">
          {state === "retry" ? "Reintentar" : "Confirmar asistencia"}
        </button>
      )}
    </div>
  );
}
