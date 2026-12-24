"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

type EventCount = {
  event: string; page: string; form: string | null; events: number; sessions: number;
};
type WebsiteJourneyReportData = {
  sessions: number;
  convertedSessions: number;
  events: EventCount[];
  sources: { source: string; sessions: number; convertedSessions: number }[];
};

const pageLabels: Record<string, string> = {
  home: "Inicio", about: "Nosotros", companies: "Empresas",
  legal: "Respaldo legal", isapre: "Ficha de Isapre", quote: "Cotizador",
};
const sourceLabels: Record<string, string> = {
  direct: "Directo", search: "Buscadores", social: "Redes sociales",
  referral: "Referencias", unknown: "Sin información",
};
const stages = [
  { title: "Formulario de portada", form: "home", events: [
    ["FormStart", "Iniciaron el formulario"],
    ["FormStep1Completed", "Completaron paso 1"],
    ["FormStep2Completed", "Completaron paso 2"],
    ["FormSubmitted", "Intentaron enviar"],
    ["Lead", "Conversión confirmada"],
  ] },
  { title: "Cotizador", form: "quote", events: [
    ["PageView", "Visitaron el cotizador"],
    ["Search", "Presionaron calcular"],
    ["PlanRequestOpened", "Abrieron una solicitud"],
    ["FormStart", "Iniciaron el formulario"],
    ["FormSubmitted", "Intentaron enviar"],
    ["Lead", "Conversión confirmada"],
  ] },
];

const fmt = (value: number) => value.toLocaleString("es-CL");

export function WebsiteJourneyReport() {
  const [days, setDays] = useState(30);
  const { data, isPending, isError, refetch, isFetching } = useQuery({
    queryKey: ["admin", "website-journey", days],
    queryFn: async (): Promise<WebsiteJourneyReportData> => {
      const response = await fetch(`/api/admin/journey?days=${days}`, { cache: "no-store" });
      if (!response.ok) throw new Error("No se pudo cargar la medición.");
      return response.json();
    },
  });
  const rate = data?.sessions ? data.convertedSessions / data.sessions * 100 : 0;

  return (
    <section className="space-y-4 rounded-2xl border border-border bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-primary-dark">Analítica web</h2>
          <p className="mt-1 text-xs text-muted">Recorrido de sesiones con consentimiento. Período independiente de los reportes comerciales.</p>
        </div>
        <div className="flex items-center gap-2">
          <select aria-label="Período de analítica web" value={days} onChange={(e) => setDays(Number(e.target.value))}
            className="rounded-lg border border-border bg-white px-3 py-2 text-sm">
            <option value={7}>7 días</option><option value={30}>30 días</option><option value={90}>90 días</option>
          </select>
          <button type="button" onClick={() => void refetch()} disabled={isFetching}
            className="rounded-lg border border-border px-3 py-2 text-sm font-semibold text-primary-dark">Actualizar</button>
        </div>
      </div>
      {isPending ? <p className="text-sm text-muted">Cargando medición…</p> :
        isError ? <p role="alert" className="text-sm text-red-700">No se pudo cargar la medición web.</p> :
        data && <>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {[
              ["Sesiones medidas", fmt(data.sessions)],
              ["Sesiones con lead", fmt(data.convertedSessions)],
              ["Tasa de conversión", `${rate.toLocaleString("es-CL", { maximumFractionDigits: 1 })}%`],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl bg-bg-layout p-3">
                <p className="text-xs text-muted">{label}</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums text-primary-dark">{value}</p>
              </div>
            ))}
          </div>
          {data.sessions === 0 && <p className="text-sm text-muted">Aún no hay sesiones medidas en este período.</p>}
          <div className="grid gap-4 lg:grid-cols-2">
            {stages.map(({ title, form, events }) => (
              <div key={form} className="space-y-3 rounded-xl border border-border p-3">
                <h3 className="font-semibold text-primary-dark">{title}</h3>
                {events.map(([event, label]) => {
                  const count = data.events.find((row) =>
                    row.event === event && row.page === form &&
                    (row.form === form || row.form === null))?.sessions ?? 0;
                  return (
                    <div key={event}>
                      <div className="mb-1 flex justify-between gap-2 text-xs"><span>{label}</span><strong>{fmt(count)}</strong></div>
                      <div className="h-2 overflow-hidden rounded-full bg-bg-layout">
                        <div className="h-full rounded-full bg-[#0a6b5e]" style={{ width: `${data.sessions ? Math.min(100, count / data.sessions * 100) : 0}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="grid gap-4 text-sm lg:grid-cols-2">
            <div className="space-y-2">
              <h3 className="font-semibold text-primary-dark">Páginas visitadas</h3>
              {data.events.filter((row) => row.event === "PageView").map((row) => (
                <div key={row.page} className="flex justify-between border-b border-border/70 py-1.5">
                  <span>{pageLabels[row.page] ?? row.page}</span><strong>{fmt(row.sessions)} sesiones</strong>
                </div>
              ))}
            </div>
            <div className="space-y-2">
              <h3 className="font-semibold text-primary-dark">Origen del tráfico</h3>
              {data.sources.map((source) => (
                <div key={source.source} className="flex justify-between gap-3 border-b border-border/70 py-1.5">
                  <span>{sourceLabels[source.source] ?? source.source}</span>
                  <span>{fmt(source.sessions)} sesiones · {fmt(source.convertedSessions)} con lead</span>
                </div>
              ))}
            </div>
          </div>
          <div className="space-y-2 text-sm">
            <h3 className="font-semibold text-primary-dark">Interacciones de interés comercial</h3>
            {[
              ["QuoteClick", "Clics hacia el cotizador"],
              ["FilterApplied", "Aplicaciones de filtros"],
              ["PlanPdfView", "Aperturas de PDF"],
              ["ContactClick", "Clics de contacto"],
              ["ScheduleClick", "Clics hacia Calendly"],
            ].map(([event, label]) => {
              const count = data.events.filter((row) => row.event === event)
                .reduce((total, row) => total + row.events, 0);
              return <div key={event} className="flex justify-between border-b border-border/70 py-1.5">
                <span>{label}</span><strong>{fmt(count)}</strong>
              </div>;
            })}
          </div>
          <p className="text-xs text-muted">El informe cuenta sesiones por etapa, incluidas las visitas directas a cada etapa. Una sesión convertida cuenta una vez, aunque envíe varias solicitudes.</p>
        </>}
    </section>
  );
}
