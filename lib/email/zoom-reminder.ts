import { renderZoomMeetingEmail, zoomEmailDetails, zoomEmailTime } from "./zoom-meeting-template";
import { buildWhatsAppUrl } from "@/lib/partner-entity/theme";

function executiveWhatsApp(phone: string | null, message?: string) {
  const mobile = phone?.replace(/[\s().-]/g, "").match(/^(?:\+?56)?(9\d{8})$/);
  return mobile ? buildWhatsAppUrl("56" + mobile[1], message) : null;
}

export function cancellationWhatsApp(phone: string | null, startsAt: Date) {
  const message = "Hola, necesito cancelar mi reunión de Zoom del " + zoomEmailTime(startsAt) +
    ". ¿Me confirmas la cancelación, por favor?";
  return executiveWhatsApp(phone, message);
}

export function buildZoomReminder(input: {
  clientName: string; startsAt: Date; joinUrl: string; confirmUrl: string;
  executive: string | null; phone: string | null;
}) {
  const subject = "Tu reunión de Zoom comienza pronto";
  const greeting = input.clientName.trim() ? "Hola, " + input.clientName.trim() + "." : "Hola.";
  const details = zoomEmailDetails(input.startsAt, input.executive);
  const contactUrl = executiveWhatsApp(input.phone);
  const cancelUrl = cancellationWhatsApp(input.phone, input.startsAt);
  const fallback = "Para contactar a tu ejecutivo o solicitar la cancelación, responde a este correo.";
  const text = [
    greeting, subject + ".", ...details, "Confirma tu asistencia antes del inicio", input.confirmUrl,
    ...(contactUrl ? ["Contactar al ejecutivo por WhatsApp\n" + contactUrl] : []),
    "Entrar a Zoom", input.joinUrl,
    cancelUrl ? "Para solicitar la cancelación, envía el mensaje a tu ejecutivo por WhatsApp.\n" + cancelUrl : fallback,
    "Equipo Isapres Premium",
  ].join("\n\n");
  const html = renderZoomMeetingEmail({
    subject, intro: greeting + " Te esperamos para tu asesoría con Isapres Premium.",
    heading: "Tu reunión", details, joinUrl: input.joinUrl, confirmUrl: input.confirmUrl,
    contactUrl, cancelUrl, help: fallback,
  });
  return { subject, text, html };
}
