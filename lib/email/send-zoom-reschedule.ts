import { Resend } from "resend";
import { buildInlineAttachmentsForHtml } from "@/lib/email/email-inline-assets";
import { getEquipoFromEmail, getResendApiKey } from "@/lib/email/resend-config";
import { renderZoomMeetingEmail, zoomEmailDetails, zoomEmailTime } from "./zoom-meeting-template";
import { meetingNotificationAddress } from "@/lib/zoom/notification-address";
import type { ZoomEmailStatus } from "@/types/zoom-meeting";

type ZoomNotice = { to: string; revision: string } & (
  | { kind: "invite"; after: Date; joinUrl: string; executive: string }
  | { kind: "change"; before: Date; after: Date; joinUrl: string }
  | { kind: "cancel"; before: Date }
);

export async function sendZoomNotice(input: ZoomNotice): Promise<ZoomEmailStatus> {
  const to = meetingNotificationAddress(input.to);
  if (!to) return "invalid";
  const help = "Si necesitas coordinar otra fecha, contacta a tu ejecutivo.";
  if (input.kind === "cancel") {
    const text = [
      "Hola,", "Cancelamos tu reunión con Isapres Premium. El enlace anterior ya no está vigente.",
      "Horario cancelado · " + zoomEmailTime(input.before) + ".", help, "Equipo Isapres Premium",
    ].join("\n\n");
    return deliverZoomEmail({ to, subject: "Reunión de Zoom cancelada", text, revision: input.revision });
  }

  const change = input.kind === "change";
  const subject = change ? "Nuevo horario de tu reunión de Zoom" : "Invitación a tu reunión de Zoom";
  const intro = change ? "Hola. Cambiamos el horario de tu reunión con Isapres Premium."
    : "Hola. Te invitamos a tu reunión con Isapres Premium.";
  const heading = change ? "Nuevo horario" : "Tu reunión";
  const details = zoomEmailDetails(input.after, change ? null : input.executive);
  if (change) details.push("Horario anterior · " + zoomEmailTime(input.before));
  const text = [
    intro, heading, ...details, "Entrar a Zoom", input.joinUrl, help, "Equipo Isapres Premium",
  ].join("\n\n");
  const html = renderZoomMeetingEmail({ subject, intro, heading, details, joinUrl: input.joinUrl, help });
  return deliverZoomEmail({ to, subject, text, html, revision: input.revision });
}

export async function deliverZoomEmail({ to, subject, text, html, revision }: {
  to: string; subject: string; text: string; html?: string; revision: string;
}): Promise<ZoomEmailStatus> {
  // Local and preview builds never mail real contacts by default.
  if (process.env.VERCEL_ENV !== "production" && process.env.APP_ENV !== "production" &&
      process.env.ZOOM_EMAIL_MODE !== "send") return "simulated";
  try {
    const resend = new Resend(getResendApiKey());
    const result = await resend.emails.send({
      from: getEquipoFromEmail(), to, subject: subject + " · Isapres Premium", text,
      ...(html && { html, attachments: buildInlineAttachmentsForHtml(html) }),
    }, { idempotencyKey: revision });
    return result.data?.id && !result.error ? "sent" : "failed";
  } catch {
    return "failed";
  }
}
