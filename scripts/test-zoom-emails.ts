import assert from "node:assert/strict";
import { test } from "node:test";
import { sendZoomNotice, deliverZoomEmail } from "@/lib/email/send-zoom-reschedule";
import { buildZoomReminder } from "@/lib/email/zoom-reminder";
import { PREMIUM_EMAIL_LOGO_CID } from "@/lib/email/email-inline-assets";

test("Correos de Zoom con diseño corporativo y enlace de participante", async (t) => {
  const messages: {
    html?: string; text: string; attachments?: { content_id: string; content: string }[];
  }[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    messages.push(JSON.parse(String(init.body)));
    return Response.json({ id: "simulado" });
  });
  const env = process.env;
  t.after(() => { process.env = env; });
  process.env = { ...env, RESEND_API_KEY: "re_mock_key", ZOOM_EMAIL_MODE: "send" };

  const to = "qa@crm.example.org";
  const before = new Date("2026-12-17T15:00:00Z");
  const after = new Date("2026-12-17T16:30:00Z");
  const executive = "Ana <Demo> & Equipo";
  const joinUrl = "https://zoom.us/test?a=1&b=2";
  const confirmUrl = "https://example.org/confirmar-zoom#prueba";
  const reminder = { clientName: "Cliente", executive, startsAt: after, joinUrl, confirmUrl };
  await sendZoomNotice({ to, revision: "invite", kind: "invite", after: before, executive, joinUrl });
  await sendZoomNotice({ to, revision: "change", kind: "change", before, after, joinUrl });
  await deliverZoomEmail({ to, revision: "reminder", ...buildZoomReminder({ ...reminder, phone: "+56912345678" }) });
  assert.equal(messages.length, 3);
  for (const [index, { html, text, attachments }] of messages.entries()) {
    assert.ok(html?.includes("cid:" + PREMIUM_EMAIL_LOGO_CID));
    assert.equal(attachments?.[0].content_id, PREMIUM_EMAIL_LOGO_CID);
    assert.ok(attachments?.[0].content);
    assert.ok(html.includes('href="https://zoom.us/test?a=1&amp;b=2"'));
    assert.ok(text.includes(joinUrl));
    for (const label of ["30 minutos", "hora de Chile", index === 0 ? "12:00" : "13:30"]) {
      assert.ok(html.includes(label) && text.includes(label));
    }
    assert.equal(html.includes("Confirmar asistencia"), index === 2);
    assert.equal(html.includes("Contactar al ejecutivo por WhatsApp"), index === 2);
    assert.equal(html.includes(confirmUrl), index === 2);
  }
  assert.ok(messages[0].html?.includes("Ana &lt;Demo&gt; &amp; Equipo"));
  assert.match(messages[1].html!, /Nuevo horario.*?13:30.*?Horario anterior.*?12:00/s);
  for (const phone of ["+56912345678", "+56 9 1234 5678", "56912345678", "912345678"]) {
    const { html, text } = buildZoomReminder({ ...reminder, phone });
    assert.match(html, /Confirmar asistencia.*href="https:\/\/wa\.me\/56912345678"[^>]*>Contactar al ejecutivo por WhatsApp<.*Entrar a Zoom/s);
    assert.match(text, /Contactar al ejecutivo por WhatsApp\nhttps:\/\/wa\.me\/56912345678\n/);
    assert.ok(html.includes("https://wa.me/56912345678?text=Hola"));
    assert.ok(html.includes("Solicitar cancelación por WhatsApp"));
  }
  for (const phone of [null, "", "+56", "+56212345678", "+5656912345678", "+56912345678?text=otro"]) {
    const fallback = buildZoomReminder({ ...reminder, phone });
    assert.ok(fallback.html.includes("responde a este correo"));
    assert.ok(!fallback.html.includes("wa.me/") && !fallback.text.includes("wa.me/"));
  }
  await sendZoomNotice({ to, revision: "cancel", kind: "cancel", before: after });
  assert.ok(messages[3].text.includes("Horario cancelado") && !messages[3].text.includes(joinUrl));
});
