"use client";

import {
  CONSENT_COOKIE, SESSION_HEADER, getJourneyPage, hasJourneyConsent,
  isJourneyId, type JourneyEvent, type JourneyForm, type JourneySource,
} from "./journey";

const SESSION_KEY = "isp_journey_session";
const SESSION_IDLE_MS = 30 * 60 * 1000;

export type ConsentChoice = "analytics" | "marketing" | "denied";

export function readJourneyConsent(): ConsentChoice | null {
  const value = document.cookie.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(CONSENT_COOKIE + "="))?.split("=")[1];
  return value === "analytics" || value === "marketing" || value === "denied" ? value : null;
}

export function writeJourneyConsent(choice: ConsentChoice) {
  document.cookie = CONSENT_COOKIE + "=" + choice +
    "; Path=/; Max-Age=15552000; SameSite=Lax" +
    (location.protocol === "https:" ? "; Secure" : "");
  if (choice === "denied") {
    try { sessionStorage.removeItem(SESSION_KEY); } catch { /* storage unavailable */ }
  }
}

function getSource(): JourneySource {
  // Keep only broad source categories. Never retain the referring URL or query.
  const source = new URLSearchParams(location.search).get("utm_source")?.toLowerCase();
  if (source && /^(facebook|instagram|meta|fb|ig|tiktok|linkedin)$/.test(source)) return "social";
  if (source && /^(google|bing|yahoo|duckduckgo)$/.test(source)) return "search";
  try {
    const hostname = new URL(document.referrer).hostname;
    if (hostname === location.hostname) return "direct";
    if (/(^|\.)(facebook\.com|instagram\.com|tiktok\.com|linkedin\.com)$/.test(hostname)) return "social";
    if (/(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com|yahoo\.com)$/.test(hostname)) return "search";
    return "referral";
  } catch {
    return "direct";
  }
}

function getSession() {
  if (typeof window === "undefined" || window.top !== window ||
      !getJourneyPage(location.pathname) || !hasJourneyConsent(document.cookie)) return null;
  try {
    const now = Date.now();
    const previous = JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "null");
    const session = previous && isJourneyId(previous.id) &&
      now - previous.lastSeen < SESSION_IDLE_MS
      ? { ...previous, lastSeen: now }
      : { id: crypto.randomUUID(), source: getSource(), lastSeen: now };
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    return session as { id: string; source: JourneySource };
  } catch {
    return null;
  }
}

export function journeyRequestHeaders(): Record<string, string> {
  const session = getSession();
  return session ? { [SESSION_HEADER]: session.id } : {};
}

export function trackJourney(event: Exclude<JourneyEvent, "Lead">, form?: JourneyForm) {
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
