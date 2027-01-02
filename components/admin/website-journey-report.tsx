"use client";

import type { FunnelRow } from "@/lib/analytics/journey-funnel";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

type EventCount = {
  event: string; page: string; form: string | null; events: number; sessions: number;
};
type WebsiteJourneyReportData = {
  sessions: number;
  totals: { event: string; total: number }[];
  convertedSessions: number;
  events: EventCount[];
  funnel: FunnelRow[];
  sources: { source: string; sessions: number; started: number; convertedSessions: number }[];
};

const actionLabels: Record<string, string> = {
  PageView: "Vistas", QuoteClick: "Clics en cotizar", Search: "Cálculos", FilterApplied: "Filtros",
  PlanPdfView: "PDF abiertos", PlanRequestOpened: "Solicitudes abiertas", FormStart: "Formularios iniciados",
  FormStep1Completed: "Paso 1 completo", FormStep2Completed: "Paso 2 completo", FormSubmitted: "Intentos de envío",
  Lead: "Solicitudes en CRM", ContactClick: "Clics de contacto", ScheduleClick: "Clics para agendar",
  ValidationStep1: "Errores de paso 1", ValidationStep2: "Errores de paso 2", ValidationStep3: "Errores de paso 3",
  SubmitError: "Errores de envío", CrmError: "Errores de CRM",
};
const pageLabels: Record<string, string> = {
  home: "Inicio", about: "Nosotros", companies: "Empresas",
  legal: "Respaldo legal", isapre: "Ficha de Isapre", quote: "Cotizador",
};
const sourceLabels: Record<string, string> = {
  direct: "Directo", search: "Buscadores", social: "Redes sociales",
  referral: "Referencias", unknown: "Sin información", google_ads: "Google Ads",
  paid_search: "Otros buscadores de pago", meta_ads: "Meta Ads", facebook: "Facebook",
  instagram: "Instagram", meta: "Meta sin medio definido", paid_social: "Otras redes de pago",
  whatsapp: "WhatsApp", email: "Correo", other_campaign: "Otras campañas",
};
const stages = [
  { title: "Formulario de portada", form: "home", events: [
    ["PageView", "Visitaron la portada"],
    ["FormStart", "Iniciaron el formulario"],
    ["FormStep1Completed", "Completaron paso 1"],
    ["FormStep2Completed", "Completaron paso 2"],
    ["FormSubmitted", "Intentaron enviar"],
    ["Lead", "Conversión confirmada"],
  ] },
  { title: "Cotizador", form: "quote", events: [
    ["PageView", "Visitaron el cotizador"],
    ["PlanRequestOpened", "Abrieron una solicitud"],
    ["FormStart", "Iniciaron el formulario"],
    ["FormSubmitted", "Intentaron enviar"],
    ["Lead", "Conversión confirmada"],
  ] },
];

function duration(seconds: number | null) {
  if (seconds === null) return "—";
  if (seconds < 1) return "<1 s";
  const rounded = Math.round(seconds);
  return rounded < 60 ? `${rounded} s` : `${Math.floor(rounded / 60)} min ${rounded % 60} s`;
}

function percent(count: number, total: number) {
  return total ? (count / total).toLocaleString("es-CL", {
    style: "percent", maximumFractionDigits: 1,
  }) : "—";
}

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

  const views = data?.events.filter(row => row.event === "PageView") ?? [];
  const uniqueViews = views.reduce((sum, row) => sum + row.sessions, 0);

  return (
    <section className="space-y-4 rounded-2xl border border-border bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-primary-dark">Analítica web</h2>
          <p className="mt-1 text-xs text-muted">Período independiente de los reportes comerciales.</p>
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
          <details className="rounded-xl border border-border p-3" open>
            <summary className="cursor-pointer text-sm font-semibold text-primary-dark">Acciones totales · todas las visitas</summary>
            <p className="my-2 text-xs text-muted">Incluye repeticiones y visitas sin consentimiento de sesión. Días calendario de Chile desde el inicio de los conteos.</p>
            <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3 lg:grid-cols-6">
              {Object.entries(actionLabels).map(([event, label]) => (
                <div key={event}><dt>{label}</dt>
                  <dd className="text-lg font-semibold tabular-nums">{fmt(data.totals.find(row => row.event === event)?.total ?? 0)}</dd>
                </div>
              ))}
            </dl>
          </details>
          <h3 className="text-sm font-semibold text-primary-dark">Recorrido de sesiones con consentimiento</h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["Sesiones medidas", fmt(data.sessions)],
              ["Vistas únicas por sesión", fmt(uniqueViews)],
              ["Sesiones con lead en CRM", fmt(data.convertedSessions)],
              ["Conversión a lead por sesión", percent(data.convertedSessions, data.sessions)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl bg-bg-layout p-3">
                <p className="text-xs text-muted">{label}</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums text-primary-dark">{value}</p>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted">
            Cada página cuenta una vez por sesión, aunque se recargue o se visite de nuevo.
            Una sesión puede incluir varias páginas. Para consultar usuarios únicos del período, usa «Total de usuarios» en GA4.
          </p>
          {data.sessions === 0 && <p className="text-sm text-muted">Aún no hay sesiones medidas en este período.</p>}
          <div className="grid gap-4 lg:grid-cols-2">
            {stages.map(({ title, form, events }) => (
              <div key={form} className="space-y-3 rounded-xl border border-border p-3">
                <h3 className="font-semibold text-primary-dark">{title}</h3>
                {events.map(([event, label]) => {
                  const step = data.funnel.find(row => row.page === form && row.event === event);
                  const count = step?.sessions ?? 0;
                  const closed = step ? step.advanced + step.abandoned : 0;
                  return (
                    <div key={event}>
                      <div className="mb-1 flex justify-between gap-2 text-xs"><span>{label}</span><strong>{fmt(count)}</strong></div>
                      <div className="h-2 overflow-hidden rounded-full bg-bg-layout">
                        <div className="h-full rounded-full bg-[#0a6b5e]" style={{ width: `${data.sessions ? count / data.sessions * 100 : 0}%` }} />
                      </div>
                      {step && event !== "Lead" && (
                        <div className="mt-1 flex flex-wrap justify-between gap-x-2 text-xs text-muted">
                          <span className={step.abandoned ? "text-amber-800" : ""}>
                            {fmt(step.abandoned)} abandonos ({percent(step.abandoned, closed)})
                          </span>
                          <span>{fmt(step.pending)} en curso</span>
                          <span>Mediana al siguiente paso · {duration(step.medianSeconds)}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          <p className="text-xs text-muted">
            Cada barra muestra la proporción de sesiones que alcanzó la etapa. El abandono se cuenta tras 30 minutos
            sin actividad, en el último recorrido sin conversión. El porcentaje compara
            abandonos con avances y excluye sesiones en curso o que cambiaron de recorrido. La mediana usa solo pasos consecutivos registrados en orden.
          </p>
          <div className="overflow-x-auto">
            <h3 className="mb-2 font-semibold text-primary-dark">Conversión por canal de entrada</h3>
            <table className="w-full text-right text-sm tabular-nums">
              <thead className="bg-bg-layout text-xs text-primary-dark">
                <tr>
                  <th className="p-2 text-left">Canal</th>
                  <th className="p-2">Sesiones</th>
                  <th className="p-2">Iniciaron formulario</th>
                  <th className="p-2">Con lead</th>
                  <th className="p-2">Conversión</th>
                </tr>
              </thead>
              <tbody>
                {data.sources.map(source => (
                  <tr key={source.source} className="border-b border-border/70">
                    <th scope="row" className="p-2 text-left font-medium">{sourceLabels[source.source] ?? source.source}</th>
                    <td className="p-2">{fmt(source.sessions)}</td>
                    <td className="p-2">{fmt(source.started)}</td>
                    <td className="p-2">{fmt(source.convertedSessions)}</td>
                    <td className="p-2 font-semibold">{percent(source.convertedSessions, source.sessions)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="grid gap-4 text-sm lg:grid-cols-2">
            <div className="space-y-2">
              <h3 className="font-semibold text-primary-dark">Páginas visitadas con permiso</h3>
              {views.map((row) => (
                <div key={row.page} className="flex justify-between border-b border-border/70 py-1.5">
                  <span>{pageLabels[row.page] ?? row.page}</span><strong>
                    {fmt(row.sessions)} {row.sessions === 1 ? "única" : "únicas"} · {fmt(row.events)} {row.events === 1 ? "total" : "totales"}
                  </strong>
                </div>
              ))}
            </div>
            <div className="space-y-2">
              <h3 className="font-semibold text-primary-dark">Puntos de fricción</h3>
              {[
                ["ValidationStep1", "Validación del paso 1"],
                ["ValidationStep2", "Validación del paso 2"],
                ["ValidationStep3", "Validación del paso 3"],
                ["SubmitError", "Error de envío o respuesta"],
                ["CrmError", "Registro sin confirmar en CRM"],
              ].flatMap(([event, label]) => data.events.filter(row => row.event === event).map(row => (
                <div key={event + row.page + row.form} className="flex justify-between gap-3 border-b border-border/70 py-1.5">
                  <span>{pageLabels[row.page]} · {label}</span>
                  <strong>{fmt(row.sessions)} sesiones · {fmt(row.events)} veces</strong>
                </div>
              )))}
              <p className="text-xs text-muted">Se muestran incidencias registradas, incluso si el usuario completó el formulario después.</p>
            </div>
          </div>
          <div className="space-y-2 text-sm">
            <h3 className="font-semibold text-primary-dark">Interacciones de interés comercial</h3>
            {[
              ["QuoteClick", "Clics hacia el cotizador"],
              ["Search", "Clics en calcular"],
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
