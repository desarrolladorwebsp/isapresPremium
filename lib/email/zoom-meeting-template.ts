import { buildEmailShell, renderEmailButton, renderHighlightBox, resolvePremiumEmailBrand } from "./email-branding";
import { escapeHtml } from "./escape-html";
import { ZOOM_MEETING_DURATION_MINUTES } from "@/lib/zoom/schedule";

const dateTime = new Intl.DateTimeFormat("es-CL", {
  timeZone: "America/Santiago", dateStyle: "full", timeStyle: "short", hourCycle: "h23",
});

export function zoomEmailTime(date: Date) {
  return dateTime.format(date) + " (hora de Chile)";
}

export function zoomEmailDetails(startsAt: Date, executive?: string | null) {
  const details = [zoomEmailTime(startsAt), "Duración de " + ZOOM_MEETING_DURATION_MINUTES + " minutos"];
  if (executive) details.push("Con " + executive);
  return details;
}

export function renderZoomMeetingEmail(input: {
  subject: string;
  intro: string;
  heading: string;
  details: string[];
  joinUrl: string;
  help: string;
  confirmUrl?: string;
  contactUrl?: string | null;
  cancelUrl?: string | null;
}) {
  const brand = resolvePremiumEmailBrand();
  const actions = input.confirmUrl ? `
    <p style="margin:0;text-align:center">Confirma tu asistencia antes de que comience la reunión.</p>
    ${renderEmailButton(brand, "Confirmar asistencia", input.confirmUrl)}
    ${input.contactUrl ? `<p style="margin:12px 0 0;text-align:center">
      <a href="${escapeHtml(input.contactUrl)}" style="display:inline-block;background:#e9f8ef;color:#07654e;border:1px solid #9edeb9;border-radius:999px;padding:12px 22px;text-decoration:none;font-size:15px;font-weight:700">Contactar al ejecutivo por WhatsApp</a>
    </p>` : ""}
    <p style="text-align:center;margin:20px 0 0"><a style="color:${brand.primaryDark};font-weight:bold" href="${escapeHtml(input.joinUrl)}">Entrar a Zoom</a></p>`
    : renderEmailButton(brand, "Entrar a Zoom", input.joinUrl);

  return buildEmailShell(brand, input.subject, `
    <h1 style="margin:0 0 16px;font-size:24px;color:${brand.primaryDark}">${escapeHtml(input.subject)}</h1>
    <p style="font-size:16px;line-height:1.5">${escapeHtml(input.intro)}</p>
    ${renderHighlightBox(brand, input.heading, input.details.map(escapeHtml))}
    ${actions}
    <div style="margin-top:28px;border-top:1px solid #d9e6e5;padding-top:16px;line-height:1.5;font-size:14px">
      ${input.cancelUrl ? `<strong>¿No puedes asistir?</strong><br><a href="${escapeHtml(input.cancelUrl)}" style="color:#07654e;font-weight:bold">Solicitar cancelación por WhatsApp</a><br>Envía el mensaje y espera la confirmación de tu ejecutivo.` : escapeHtml(input.help)}
    </div>`, "Isapres Premium · Este enlace es personal. Evita compartirlo.");
}
