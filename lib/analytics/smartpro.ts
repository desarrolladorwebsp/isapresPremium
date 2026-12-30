import { createHash, createHmac } from "node:crypto";
import {
  hasJourneyConsent,
  isJourneyId,
  type JourneyEvent,
  type JourneyPage,
  type JourneySource,
} from "./journey";

type Event = { id: string; sessionId: string; event: string; page: JourneyPage; source?: JourneySource };
const interactions = {
  PageView: "page_view",
  QuoteClick: "quote_click",
  ContactClick: "contact_click",
  ScheduleClick: "schedule_click",
  Search: "search",
  FilterApplied: "filter_applied",
  PlanPdfView: "document_view",
  PlanRequestOpened: "request_open",
  FormStart: "form_start",
  FormStep1Completed: "form_step_1",
  FormStep2Completed: "form_step_2",
  FormSubmitted: "form_attempt",
  SubmitError: "form_error",
  ValidationStep1: "form_invalid",
  ValidationStep2: "form_invalid",
  ValidationStep3: "form_invalid",
} satisfies Record<Exclude<JourneyEvent, "Lead" | "CrmError">, string>;

const channels: Record<JourneySource, string> = {
  direct: "direct",
  search: "organic",
  referral: "referral",
  social: "social",
  email: "email",
  google_ads: "paid",
  paid_search: "paid",
  meta_ads: "paid",
  paid_social: "paid",
  facebook: "social",
  instagram: "social",
  meta: "social",
  whatsapp: "social",
  other_campaign: "unknown",
};

// No se transmiten los UUID del sitio, los del CRM ni datos de la solicitud comercial.
function anonymousId(secret: string, label: string) {
  const bytes = createHmac("sha256", secret)
    .update("smartpro:" + label)
    .digest();
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.subarray(0, 16).toString("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

function isLive() {
  return process.env.NODE_ENV === "production" && process.env.VERCEL_ENV === "production";
}

export function smartProEnabled() {
  if (isLive()) return /^sk_live_[a-zA-Z0-9_-]{43}$/.test(process.env.SMARTPRO_ANALYTICS_SECRET ?? "");
  return (
    process.env.NODE_ENV === "development" &&
    process.env.NEXT_PUBLIC_SMARTPRO_LOCAL_PILOT === "1" &&
    !process.env.VERCEL &&
    process.env.APP_ENV !== "production" &&
    process.env.SMARTPRO_ANALYTICS_SECRET?.startsWith("sk_test_") === true
  );
}

export function smartProRecords(headers: Headers, event: Event, secret: string, outcome: boolean) {
  const cookies = headers.get("cookie") ?? "";
  const current = cookies
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith("isp_journey_session="))
    ?.split("=")[1];
  if (
    headers.get("origin") !== (isLive() ? "https://isaprespremium.cl" : "http://127.0.0.1:3228") ||
    !hasJourneyConsent(cookies) ||
    !cookies.split(";").some((c) => c.trim() === "isp_smartpro_v1=allowed") ||
    !isJourneyId(event.sessionId) ||
    current?.split(".")[0] !== event.sessionId ||
    (headers.has("sec-fetch-site") && headers.get("sec-fetch-site") !== "same-origin")
  )
    return [];
  const row = (name: string) => ({
    name,
    path: event.page === "home" ? "/" : event.page === "quote" ? "/cotizar" : "/otra",
    id: anonymousId(secret, "event:" + name + ":" + event.id),
    sessionId: anonymousId(secret, "session:" + event.sessionId),
    visitorId: anonymousId(secret, "visitor:" + event.sessionId),
    channel: event.source ? channels[event.source] : "unknown",
  });
  if (outcome) {
    if (event.event === "CrmError") return [row("form_error")];
    if (
      event.event !== "Lead" ||
      !["home", "quote"].includes(event.page) ||
      event.id !== "lead:" + event.page + ":" + event.sessionId
    )
      return [];
    return [row("form_submitted"), row("lead")];
  }
  if (!isJourneyId(event.id) || !Object.hasOwn(interactions, event.event)) return [];
  return [row(interactions[event.event as keyof typeof interactions])];
}

async function send(secret: string, event: ReturnType<typeof smartProRecords>[number]) {
  const path = "/api/v1/analytics/" + (event.name === "lead" ? "conversions" : "events");
  const body = JSON.stringify(event);
  const digest = createHash("sha256").update(body).digest("hex");
  for (let attempt = 0; attempt < 2; attempt++) {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const payload = ["v1", timestamp, "POST", path, digest].join("\n");
    const signature = createHmac("sha256", secret).update(payload).digest("hex");
    const response = await fetch((isLive() ? "https://smartpro.cl" : "http://127.0.0.1:3227") + path, {
      method: "POST",
      body,
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + secret,
        "X-SmartPro-Timestamp": timestamp,
        "X-SmartPro-Signature": "v1=" + signature,
        "X-SmartPro-Site": isLive() ? "isaprespremium.cl" : "isaprespremium.test",
        "Idempotency-Key": digest,
      },
    }).catch(() => null);
    if (response?.ok) {
      const receipt = await response.json().catch(() => null);
      if (receipt?.data?.accepted === 1 || receipt?.data?.duplicates === 1) return;
      break;
    }
    if (response && response.status < 500) break;
  }
  console.warn("SmartPro: medición no confirmada");
}

export async function forwardToSmartPro(headers: Headers, event: Event, outcome = false) {
  const secret = process.env.SMARTPRO_ANALYTICS_SECRET;
  if (!secret || !smartProEnabled()) return;
  try {
    await Promise.all(smartProRecords(headers, event, secret, outcome).map((record) => send(secret, record)));
  } catch {
    console.warn("SmartPro: medición no disponible");
  }
}
