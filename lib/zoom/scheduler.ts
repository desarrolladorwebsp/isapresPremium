import { CALENDLY_TEAM_LABELS, type CalendlyTeamId } from "@/lib/calendly/labels";
import { extractPipelineNoteStamp, listPipelineModificationLines, stripPipelineNotePrefix } from "@/lib/client-pipeline/note-stamp";

const bookedAt = new Intl.DateTimeFormat("es-CL", { timeZone: "America/Santiago", dateStyle: "short", timeStyle: "short" });
const slot = new Intl.DateTimeFormat("es-CL", { timeZone: "America/Santiago", dateStyle: "medium", timeStyle: "short" });

/** Only use the creation entry for this booking, never the last person to edit the client. */
export function schedulerFromHistory(notes: string | null, startsAt: Date, meeting?: {
  team: CalendlyTeamId;
  createdAt: Date;
  scheduledByName: string | null;
}) {
  if (meeting?.scheduledByName?.trim()) return meeting.scheduledByName.trim();
  if (!notes) return null;
  const authors = new Set<string>();
  const when = slot.format(startsAt);
  for (const line of listPipelineModificationLines(notes)) {
    const stamp = extractPipelineNoteStamp(line);
    const body = stripPipelineNotePrefix(line);
    const author = stamp?.match(/^\[([^·]+) · (.+)\]$/);
    if (!author) continue;
    if (meeting) {
      if (!body.startsWith("Reunión Zoom agendada para ") || !body.includes(" · " + CALENDLY_TEAM_LABELS[meeting.team] + ".")) continue;
      // The Zoom response can cross the minute boundary after creating the local reservation.
      if (![0, 60_000].some((delta) => bookedAt.format(new Date(+meeting.createdAt + delta)) === author[1])) continue;
    } else if (!body.startsWith("Agendado para " + when + ".") &&
               !body.startsWith("Reunión Zoom agendada para " + when + ".") &&
               !(body.startsWith("Redirigido a Ejecutivo Isapres Premium.") && body.includes("Atención solicitada: " + when + "."))) {
      continue;
    }
    authors.add(author[2].trim());
  }
  return authors.size === 1 ? [...authors][0] : null;
}
