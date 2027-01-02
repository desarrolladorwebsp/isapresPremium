"use client";

import {
  CONSENT_COOKIE, SESSION_HEADER, getJourneyPage, type BrowserEvent, type JourneyForm,
} from "./journey";

import { trackGoogle } from "./google-analytics";

import { clearSession, getSession } from "./journey-session";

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
    clearSession();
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
