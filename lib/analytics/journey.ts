export const journeyPages = [
  "home", "about", "companies", "legal", "isapre", "quote",
] as const;

export const journeyEvents = [
  "PageView", "QuoteClick", "Search", "FilterApplied", "PlanPdfView",
  "PlanRequestOpened", "FormStart", "FormStep1Completed",
  "FormStep2Completed", "FormSubmitted", "ContactClick",
  "ScheduleClick", "Lead",
] as const;

export const journeySources = ["direct", "search", "social", "referral"] as const;

export type JourneyPage = (typeof journeyPages)[number];
export type JourneyEvent = (typeof journeyEvents)[number];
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
  return { id: `lead:${form}:${sessionId}`, sessionId, event: "Lead", page: form, form };
}
