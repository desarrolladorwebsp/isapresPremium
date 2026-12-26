export const journeyPages = [
  "home", "about", "companies", "legal", "isapre", "quote",
] as const;

export const journeyEvents = [
  "PageView", "QuoteClick", "Search", "FilterApplied", "PlanPdfView",
  "PlanRequestOpened", "FormStart", "FormStep1Completed",
  "FormStep2Completed", "FormSubmitted", "ContactClick",
  "ScheduleClick", "Lead", "ValidationStep1", "ValidationStep2",
  "ValidationStep3", "SubmitError", "CrmError",
] as const;

export const journeySources = [
  "direct", "search", "social", "referral", "google_ads", "paid_search",
  "meta_ads", "facebook", "instagram", "meta", "paid_social", "email",
  "whatsapp", "other_campaign",
] as const;

export const SESSION_IDLE_MS = 30 * 60 * 1000;

export type JourneyPage = (typeof journeyPages)[number];
export type JourneyEvent = (typeof journeyEvents)[number];
export type BrowserEvent = Exclude<JourneyEvent, "Lead" | "CrmError">;
export type JourneySource = (typeof journeySources)[number];
export type JourneyForm = "home" | "quote";

export const CONSENT_COOKIE = "isp_journey_consent";
export const SESSION_HEADER = "x-journey-session";

export function getJourneyPage(path: string): JourneyPage | null {
  if (path === "/") return "home";
  if (path === "/nosotros") return "about";
  if (path === "/empresas") return "companies";
  if (path === "/respaldo-legal") return "legal";
  if (path === "/cotizador") return "quote";
  if (/^\/isapres\/[a-z0-9-]+$/.test(path)) return "isapre";
  return null;
}

export function isJourneyId(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function hasJourneyConsent(cookie: string): boolean {
  return cookie.split(";").some((part) => {
    const [key, value] = part.trim().split("=");
    return key === CONSENT_COOKIE && (value === "analytics" || value === "marketing");
  });
}

export function confirmedJourneyLead(headers: Headers, form: JourneyForm) {
  const sessionId = headers.get(SESSION_HEADER);
  if (!isJourneyId(sessionId) || !hasJourneyConsent(headers.get("cookie") ?? "")) return null;
  const channel = headers.get("x-journey-source");
  const source = journeySources.find(value => value === channel);
  return { id: `lead:${form}:${sessionId}`, sessionId, event: "Lead", page: form, form, source };
}
