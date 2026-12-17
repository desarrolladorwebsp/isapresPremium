"use client";

import { useLayoutEffect, useRef } from "react";
import { useExecutiveCalendarQuery } from "@/hooks/query/use-executive-calendar-query";
import { CALENDLY_TEAM_LABELS, type CalendlyTeamId } from "@/lib/calendly/labels";
import { joinClasses } from "@/lib/utils";
import { endOfMeeting, meetingDayStart, meetingTime, moveMeetingDay, ZOOM_MEETING_DURATION_MINUTES } from "@/lib/zoom/schedule";
import type { ClientContactMethod } from "@/types/client-pipeline";

const minute = 60_000;
const step = 15 * minute;
const length = ZOOM_MEETING_DURATION_MINUTES * minute;
const dayTitle = new Intl.DateTimeFormat("es-CL", {
  timeZone: "America/Santiago", weekday: "long", day: "numeric", month: "long",
});

type Slot = {
  id: string;
  name: string;
  executive: string | null | undefined;
  team?: CalendlyTeamId | null;
  channel?: ClientContactMethod | null;
  start: number;
  preview?: boolean;
};

type Block = {
  from: number;
  to: number;
  lanes: number[];
  cards: (Slot & { lane: number })[];
};

// Skip long empty stretches. Overlapping meetings occupy separate lanes.
export function arrangeMeetings(slots: Slot[]) {
  const blocks: Block[] = [];
  for (const slot of [...slots].sort((a, b) => a.start - b.start)) {
    let block = blocks[blocks.length - 1];
    if (!block || slot.start - block.to > 2 * step) {
      block = { from: Math.floor(slot.start / step) * step - step, to: 0, cards: [], lanes: [] };
      blocks.push(block);
    }
    const free = block.lanes.findIndex((until) => until <= slot.start);
    const lane = free < 0 ? block.lanes.length : free;
    block.lanes[lane] = slot.start + length;
    block.to = Math.ceil((slot.start + length) / step) * step;
    block.cards.push({ ...slot, lane });
  }
  return blocks;
}

function TimeBlock({ block }: { block: Block }) {
  const ticks = (block.to - block.from) / step;
  const width = 100 / block.lanes.length;
  return (
    <div className="relative my-3 ml-12 mr-1" style={{ height: `${ticks * 3.6}rem` }}>
      {Array.from({ length: ticks + 1 }, (_, i) => (
        <div key={i} className="absolute inset-x-0 border-t border-slate-300" style={{ top: `${100 * i / ticks}%` }}>
          <span className="absolute -left-12 -translate-y-1/2 text-xs tabular-nums text-slate-600">
            {meetingTime(new Date(block.from + i * step))}
          </span>
        </div>
      ))}
      {block.cards.map((card) => {
        const start = new Date(card.start);
        const executive = card.executive?.trim() || "Sin asignar";
        const label = card.channel === "WHATSAPP" ? "WhatsApp" : card.team
          ? CALENDLY_TEAM_LABELS[card.team] : card.channel === "ZOOM" ? "Zoom" : "Llamado";
        const hours = meetingTime(start) + " – " + meetingTime(endOfMeeting(start));
        return (
          <article key={card.id} data-preview={card.preview || undefined}
            title={`${card.name} · Ejecutivo: ${executive} · ${label} · ${hours}`}
            className={joinClasses(
              "absolute flex flex-col justify-center rounded-lg border px-2.5 text-xs leading-5 text-primary-dark",
              card.preview
                ? card.channel === "WHATSAPP" ? "border-emerald-600! bg-emerald-50" : "border-blue-500! bg-sky-100"
                : "border-slate-300 border-l-4 border-l-amber-500! bg-slate-50",
            )}
            style={{
              top: `${(card.start - block.from) / (block.to - block.from) * 100}%`,
              height: `calc(${100 * length / (block.to - block.from)}% - 2px)`,
              left: `calc(${card.lane * width}% + 3px)`, width: `calc(${width}% - 5px)`,
            }}>
            {card.preview && <span className="sr-only">Vista previa</span>}
            <strong className="truncate text-sm">{card.name}</strong>
            <span className="line-clamp-2 break-words">Ejecutivo: {executive}</span>
            <span>{label}</span>
            <span className="font-medium tabular-nums">{hours}</span>
          </article>
        );
      })}
    </div>
  );
}

export function MeetingDayAgenda({ day, preview, clientId, onDayChange, availability }: {
  day: string;
  clientId: string;
  preview?: Slot;
  onDayChange: (day: string) => void;
  availability?: string;
}) {
  const from = meetingDayStart(day);
  const to = meetingDayStart(moveMeetingDay(day, 1));
  const events = useExecutiveCalendarQuery({
    from: new Date(+from - length).toISOString(),
    to: new Date(+to + length).toISOString(),
  });
  const slots: Slot[] = (events.data ?? []).flatMap((event) => {
    if (event.clientId === clientId || event.kind !== "call") return [];
    const start = Date.parse(event.startsAt);
    const onDay = start < +to && start + length > +from;
    if (!onDay && (!preview || Math.abs(preview.start - start) >= length)) return [];
    return [{
      id: event.id, start, name: event.clientName, executive: event.scheduledByName ?? event.assignedExecutiveName,
      team: event.zoomTeam ?? event.calendlyTeam, channel: event.contactMethod,
    }];
  });
  const blocks = arrangeMeetings(preview ? [...slots, preview] : slots);
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    const card = el?.querySelector<HTMLElement>("[data-preview]");
    if (!el) return;
    if (!card) { el.scrollTo(0, 0); return; }
    const rect = card.getBoundingClientRect();
    const bounds = el.getBoundingClientRect();
    el.scrollTop += rect.top - bounds.top - (el.clientHeight - rect.height) / 2;
    el.scrollLeft += rect.left - bounds.left - (el.clientWidth - rect.width) / 2;
  }, [day, preview?.start, events.data]);

  const title = dayTitle.format(new Date(day + "T12:00:00Z"));
  return (
    <section aria-label="Agenda del día" className="min-w-0 bg-[#eff5fc] p-4 sm:p-6">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-lg font-bold">Agenda del día</h3>
        <div className="flex gap-2">
          {[-1, 1].map((delta) => (
            <button key={delta} type="button" aria-label={delta < 0 ? "Día anterior" : "Día siguiente"}
              className="grid size-10 place-items-center rounded-lg border border-slate-300 bg-white hover:border-blue-500"
              onClick={() => onDayChange(moveMeetingDay(day, delta))}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d={delta < 0 ? "M15 5l-7 7 7 7" : "M9 5l7 7-7 7"} />
              </svg>
            </button>
          ))}
        </div>
      </div>
      <p className="mt-2 font-semibold">{title.charAt(0).toUpperCase() + title.slice(1)}</p>
      <p className="mb-3 text-xs text-slate-600">Hora de Chile</p>
      <div ref={scroller} className="max-h-72 overflow-auto overscroll-x-contain" tabIndex={0} aria-label="Reuniones del día">
        {events.isError ? <p role="alert" className="text-sm text-red-800">No se pudo cargar la agenda. <button type="button" className="underline" onClick={() => void events.refetch()}>Reintentar</button></p>
          : events.isLoading ? <p role="status" className="text-sm">Cargando agenda…</p>
          : !blocks.length ? <p className="rounded-lg border border-dashed border-slate-300 bg-white/70 p-5 text-sm text-slate-600">Sin reuniones para este día.</p> : null}
        {blocks.map((block) => (
          <div key={block.from} className="flow-root mb-2" style={{ minWidth: `${3.5 + 8.25 * block.lanes.length}rem` }}>
            <TimeBlock block={block} />
          </div>
        ))}
      </div>
      {availability && <p className="mt-3 flex items-center gap-2 text-sm font-semibold text-green-800">
        <span aria-hidden="true" className="grid size-5 place-items-center rounded-full border-2 leading-none">✓</span>
        {availability} disponible en este horario
      </p>}
    </section>
  );
}
