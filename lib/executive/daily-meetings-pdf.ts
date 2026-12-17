import { readFile } from "node:fs/promises";
import path from "node:path";
import { PageSizes, PDFDocument, StandardFonts, rgb, type PDFFont, type RGB } from "pdf-lib";
import { meetingTime } from "@/lib/zoom/schedule";

export type DailyMeeting = {
  start: Date;
  channel: "Zoom" | "WhatsApp";
  client: string;
  executive: string;
  plan: string;
  author: string | null;
  team: string | null;
  status: string;
};

const navy = rgb(0.04, 0.14, 0.32);
const muted = rgb(0.28, 0.37, 0.49);
const white = rgb(1, 1, 1);
const channels = {
  Zoom: { solid: rgb(0.09, 0.35, 0.82), tint: rgb(0.93, 0.96, 1), dot: rgb(0.25, 0.79, 1) },
  WhatsApp: { solid: rgb(0.01, 0.48, 0.32), tint: rgb(0.91, 0.98, 0.94), dot: rgb(0.31, 0.9, 0.64) },
};
const perPage = 6;

// Fit CRM text into the available lines, including values without spaces.
function fit(value: string, font: PDFFont, size: number, width: number, lines = 1): string {
  const fits = (s: string) => font.widthOfTextAtSize(s, size) <= width;
  if (fits(value)) return value;
  let end = Math.min(value.length, Math.ceil(width / (size * 0.15)));
  while (end && !fits(value.slice(0, end) + (lines === 1 ? "…" : ""))) end--;
  if (lines === 1) return value.slice(0, end).trimEnd() + "…";
  const cut = value.lastIndexOf(" ", end);
  const split = cut > 0 ? cut : end;
  return value.slice(0, split) + "\n" + fit(value.slice(split).trimStart(), font, size, width, lines - 1);
}

export async function buildDailyMeetingsPdf(day: string, rows: DailyMeeting[]) {
  const doc = await PDFDocument.create();
  doc.setTitle("Reuniones del día · " + day);
  doc.setAuthor("Isapres Premium");
  const logo = await doc.embedPng(await readFile(path.join(process.cwd(), "public", "logo-isapres-premium.png")));
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  // Standard PDF fonts use WinAnsi. Unsupported characters must not break the whole report.
  const supported = new Set(regular.getCharacterSet());
  const clean = (s: string) => Array.from(s.normalize("NFC").replace(/\s+/g, " "))
    .filter(c => supported.has(c.codePointAt(0)!)).join("").trim() || "—";

  const date = new Intl.DateTimeFormat("es-CL", { dateStyle: "full", timeZone: "America/Santiago" })
    .format(new Date(day + "T12:00:00Z"));
  const zoom = rows.filter(r => r.channel === "Zoom").length;
  const pages = Math.ceil(rows.length / perPage);
  const [width, height] = PageSizes.A4;
  const margin = 28;
  const right = width - margin;

  for (let index = 0; index < pages; index++) {
    const page = doc.addPage(PageSizes.A4);
    const text = (s: string, x: number, baseline: number, size: number, font = regular, color = navy) =>
      page.drawText(s, { x, y: height - baseline, font, size, color, lineHeight: size + 2 });
    const alignRight = (s: string, baseline: number, size: number, font = regular, color = muted) =>
      text(s, right - font.widthOfTextAtSize(s, size), baseline, size, font, color);
    const box = (x: number, top: number, w: number, h: number, color: RGB, r = 0) => {
      if (!r) return page.drawRectangle({ x, y: height - top - h, width: w, height: h, color });
      page.drawSvgPath([
        "M", r, 0, "H", w-r, "Q", w, 0, w, r, "V", h-r, "Q", w, h, w-r, h,
        "H", r, "Q", 0, h, 0, h-r, "V", r, "Q", 0, 0, r, 0, "Z",
      ].join(" "), { x, y: height - top, color });
    };

    box(0, 0, width, 5, rgb(0, 0.64, 0.62));
    box(width * 0.72, 0, width * 0.28, 5, rgb(0.16, 0.74, 0.48));
    page.drawImage(logo, { x: margin, y: height - 64, ...logo.scaleToFit(138, 41) });
    alignRight(date.charAt(0).toUpperCase() + date.slice(1), 41, 13, bold, navy);
    alignRight("Hora de Chile", 57, 10);
    box(margin, 82, right - margin, 51, navy, 10);
    text("Reuniones del día", margin + 17, 114, 19, bold, white);
    let edge = right - 18;
    for (const channel of ["WhatsApp", "Zoom"] as const) {
      const label = (channel === "Zoom" ? zoom : rows.length - zoom) + " " + channel;
      edge -= bold.widthOfTextAtSize(label, 11);
      text(label, edge, 111, 11, bold, white);
      page.drawCircle({ x: edge - 10, y: height - 107, size: 4, color: channels[channel].dot });
      edge -= 33;
    }

    rows.slice(index * perPage, (index + 1) * perPage).forEach((row, i) => {
      const y = 149 + i * 108;
      const { solid, tint } = channels[row.channel];
      const x = margin + 117;
      box(margin, y, right - margin, 98, tint, 10);
      box(margin, y, 101, 98, solid, 10);
      box(margin + 91, y, 10, 98, solid);
      const centered = (s: string, offset: number, size: number, font = bold) =>
        text(s, margin + (101 - font.widthOfTextAtSize(s, size)) / 2, y + offset, size, font, white);
      centered(meetingTime(row.start), row.team ? 39 : 48, 23);
      centered(row.channel, row.team ? 58 : 68, 12);
      if (row.team) centered(row.team, 76, 10, regular);

      const status = clean(row.status);
      const tagWidth = bold.widthOfTextAtSize(status, 9) + 18;
      const alert = row.status === "Cancelada" || row.status === "No asistió";
      box(right - tagWidth - 12, y + 12, tagWidth, 21, white, 8);
      text(status, right - tagWidth - 3, y + 26, 9, bold, alert ? rgb(0.71, 0.13, 0.19) : solid);
      text("CLIENTE", x, y + 17, 8, bold, solid);
      const name = clean(row.client);
      const nameWidth = right - x - tagWidth - 22;
      if (bold.widthOfTextAtSize(name, 14) <= nameWidth) {
        text(name, x, y + 35, 14, bold);
      } else {
        text(fit(name, bold, 11, nameWidth, 2), x, y + 30, 11, bold);
      }
      text("EJECUTIVO", x, y + 56, 8, bold, solid);
      text("PLAN DE INTERÉS", x + 183, y + 56, 8, bold, solid);
      const executive = clean(row.executive);
      if (row.author && row.author !== row.executive) {
        const size = regular.widthOfTextAtSize(executive, 11) > 170 ? 9 : 11;
        const label = fit(executive, regular, size, 170, 2);
        text(label, x, y + (label.includes("\n") ? 68 : 72), size);
        text(fit("Agendó " + clean(row.author), regular, 8.5, 170), x, y + 90, 8.5, regular, muted);
      } else {
        text(fit(executive, regular, 11, 170, 2), x, y + 72, 11);
      }
      text(fit(clean(row.plan), regular, 11, right - x - 195, 2), x + 183, y + 72, 11);
    });

    box(margin, 802, right - margin, 1, rgb(0.83, 0.88, 0.92));
    text("Isapres Premium   ·   Uso interno", margin, 821, 9, regular, muted);
    alignRight("Página " + (index + 1) + " de " + pages, 821, 9);
  }
  return Uint8Array.from(await doc.save());
}
