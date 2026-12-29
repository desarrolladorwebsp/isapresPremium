"use client";

import {
  CONSENT_COOKIE, SESSION_HEADER, getJourneyPage, hasJourneyConsent,
  isJourneyId, journeySources, SESSION_IDLE_MS, type BrowserEvent, type JourneyForm, type JourneySource,
} from "./journey";

import { trackGoogle } from "./google-analytics";

const SESSION_KEY = "isp_journey_session";

function setSessionCookie(value: string, seconds: number) {
  document.cookie = `${SESSION_KEY}=${value}; Path=/; Max-Age=${seconds}; SameSite=Lax` +
    (location.protocol === "https:" ? "; Secure" : "");
}

export type ConsentChoice = "analytics" | "marketing" | "denied";

export function readJourneyConsent(): ConsentChoice | null {
  const value = document.cookie.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(CONSENT_COOKIE + "="))?.split("=")[1];
  return value === "analytics" || value === "marketing" || value === "denied" ? value : null;
}

export function isNewJourneyVisit(type: string | undefined, referrer: string, origin: string) {
  if (type !== "navigate") return false;
  return !referrer || new URL(referrer).origin !== origin;
}

export function writeJourneyConsent(choice: ConsentChoice) {
  document.cookie = CONSENT_COOKIE + "=" + choice +
    (choice === "denied" ? "" : "; Max-Age=15552000") + "; Path=/; SameSite=Lax" +
    (location.protocol === "https:" ? "; Secure" : "");
  if (choice === "denied") {
    setSessionCookie("", 0);
  }
}

function getSource(): JourneySource {
  // Keep only broad source categories. Never retain the referring URL or query.
  const params = new URLSearchParams(location.search);
  const source = params.get("utm_source")?.trim().toLowerCase() ?? "";
  const medium = params.get("utm_medium")?.trim().toLowerCase() ?? "";
  const paid = /^(paid|paid_social|paidsocial|paid-social|cpc|ppc|cpm|paid_search|display)$/.test(medium);
  if (params.get("gclid") || params.get("gbraid") || params.get("wbraid")) return "google_ads";
  if (/^(email|e-mail|newsletter)$/.test(medium)) return "email";
  if (/^(whatsapp|wa)$/.test(source)) return "whatsapp";
  if (/^(facebook|instagram|meta|fb|ig)$/.test(source)) {
    if (paid) return "meta_ads";
    if (source === "meta") return "meta";
    return source === "instagram" || source === "ig" ? "instagram" : "facebook";
  }
  if (/^(google|bing|yahoo|duckduckgo)$/.test(source)) {
    if (!paid) return "search";
    return source === "google" ? "google_ads" : "paid_search";
  }
  if (/^(linkedin|tiktok|twitter|x|pinterest|youtube)$/.test(source) || medium.includes("social")) {
    return paid ? "paid_social" : "social";
  }
  if (medium === "referral") return "referral";
  if (medium === "organic") return "search";
  if (source || medium) return "other_campaign";
  let host = "";
  try {
    host = new URL(document.referrer).hostname;
  } catch { /* Direct visits have no referrer. */ }
  if (/(^|\.)instagram\.com$/.test(host)) return "instagram";
  if (/(^|\.)(facebook\.com|fb\.com)$/.test(host)) return "facebook";
  if (params.get("fbclid")) return "meta";
  if (!host || host === location.hostname) return "direct";
  if (/(^|\.)(whatsapp\.com|wa\.me)$/.test(host)) return "whatsapp";
  if (/(^|\.)(tiktok\.com|linkedin\.com|youtube\.com|t\.co|x\.com)$/.test(host)) return "social";
  if (/(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com|yahoo\.com)$/.test(host)) return "search";
  return "referral";
}

function getSession() {
  if (typeof window === "undefined" || window.top !== window ||
      !getJourneyPage(location.pathname) || !hasJourneyConsent(document.cookie)) return null;
  try {
    // The public cotizador opens in a new tab. Keep first-touch attribution
    // across tabs without putting any tracking identifiers into links.
    const raw = document.cookie.split(";").map(part => part.trim())
      .find(part => part.startsWith(SESSION_KEY + "="))?.slice(SESSION_KEY.length + 1);
    const [storedId, storedSource] = (raw ?? "").split(".");
    const source = journeySources.find(value => value === storedSource);
    const session = isJourneyId(storedId) && source
      ? { id: storedId, source }
      : { id: crypto.randomUUID(), source: getSource() };
    setSessionCookie(`${session.id}.${session.source}`, SESSION_IDLE_MS / 1000);
    return session;
  } catch {
    return null;
  }
}

export function journeyRequestHeaders(): Record<string, string> {
  const session = getSession();
  return session ? { [SESSION_HEADER]: session.id, "x-journey-source": session.source } : {};
}

export function trackJourney(event: BrowserEvent, form?: JourneyForm) {
  countJourney(event);
  trackSession(event, form);
  trackGoogle(event);
}

export function countJourney(event: BrowserEvent) {
  if (typeof window === "undefined" || window.top !== window) return;
  const page = getJourneyPage(location.pathname);
  if (!page) return;
  void fetch("/api/journey/count", {
    method: "POST", mode: "same-origin", credentials: "omit", referrerPolicy: "no-referrer",
    headers: { "Content-Type": "application/json" }, keepalive: true,
    body: JSON.stringify({ page, event }),
  }).catch(() => undefined);
}

export function trackSession(event: BrowserEvent, form?: JourneyForm) {
  const session = getSession();
  const page = typeof window !== "undefined" ? getJourneyPage(location.pathname) : null;
  if (!session || !page) return;
  const body = JSON.stringify({
    id: crypto.randomUUID(), sessionId: session.id, event, page, form,
    source: session.source,
  });
  // Keepalive also covers clicks that immediately navigate to another page.
  void fetch("/api/journey", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    keepalive: true,
    credentials: "same-origin",
    referrerPolicy: "origin",
  }).catch(() => undefined);
}
