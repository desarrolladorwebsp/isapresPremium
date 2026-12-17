import { meetingNotificationAddress } from "@/lib/zoom/notification-address";
import type { ZoomEmailStatus } from "@/types/zoom-meeting";

export function zoomNoticeMessage(message: string, status?: ZoomEmailStatus) {
  const suffix = {
    sent: "El servicio de correo aceptó el aviso.",
    simulated: "Correo simulado en desarrollo. No se envió al cliente.",
    invalid: "La ficha no tiene un correo válido. No se envió el aviso.",
    failed: "No se pudo confirmar el envío del correo. Contacta al cliente.",
    skipped: "Sin envío de correo.",
  };
  return status ? message + " " + suffix[status] : message;
}

export function ZoomNotificationChoice({ email, notify, onChange, disabled }: {
  email?: string | null;
  notify: boolean;
  onChange: (notify: boolean) => void;
  disabled: boolean;
}) {
  const address = meetingNotificationAddress(email);
  return address ? (
    <label className="flex min-w-0 cursor-pointer items-start gap-2 rounded-lg border border-border bg-white p-3 text-sm">
      <input className="mt-1" type="checkbox" checked={notify} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="break-all">Avisar por correo a {address}</span>
    </label>
  ) : <p className="text-sm text-muted">La ficha no tiene un correo válido. El cambio se guardará sin enviar aviso.</p>;
}

export function ZoomInviteHint({ email }: { email?: string | null }) {
  const address = meetingNotificationAddress(email);
  return <p className="break-all text-xs font-normal text-muted">
    {address ? `Invitación automática al confirmar la reserva · ${address}` : "Sin correo válido para enviar la invitación."}
  </p>;
}
