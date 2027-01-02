"use client";

import { getSession } from "./journey-session";

import { getJourneyPage, hasJourneyConsent, type JourneyEvent } from "./journey";

const id = process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID?.trim() ?? "";
const consent = "isp_ga4";
const events = {
  PageView: "page_view", QuoteClick: "quote_click", ContactClick: "contact_click",
  ScheduleClick: "schedule_click", FormStart: "journey_start",
  FormStep1Completed: "step_1_complete", FormStep2Completed: "step_2_complete",
  FormSubmitted: "submission_attempt", SubmitError: "submission_error", Lead: "generate_lead",
} satisfies Partial<Record<JourneyEvent, string>>;

let current: string | null = null;
let loaded = false;
type AnalyticsWindow = Window & { dataLayer?: unknown[] };

export function googleAvailable() {
  return /^G-[A-Z0-9]{6,16}$/.test(id) && typeof window !== "undefined" &&
    location.origin === "https://isaprespremium.cl" && window.top === window;
}

function permitted() {
  return googleAvailable() && hasJourneyConsent(document.cookie) &&
    document.cookie.split(";").some(part => part.trim() === consent + "=yes");
}

export function setGoogleConsent(allow: boolean) {
  if (!googleAvailable()) return;
  document.cookie = consent + "=" + (allow ? "yes" : "") +
    "; Path=/; Secure; SameSite=Lax; Max-Age=" + (allow ? 15552000 : 0);
  if (!allow) {
    stopGoogle();
    for (const part of document.cookie.split(";")) {
      const name = part.trim().split("=")[0];
      if (/^ispga_ga(?:_[A-Z0-9]+)?$/.test(name)) {
        document.cookie = name + "=; Path=/; Secure; Max-Age=0";
      }
    }
  }
}

function tag(...args: unknown[]): void;
function tag() {
  const browser = window as AnalyticsWindow;
  // gtag.js consumes arguments objects from its queue.
  // eslint-disable-next-line prefer-rest-params
  (browser.dataLayer ??= []).push(arguments);
}

export function stopGoogle() {
  current = null;
  if (loaded) Reflect.set(window, `ga-disable-${id}`, true);
}

export function syncGooglePage() {
  const page = getJourneyPage(location.pathname);
  if (!permitted() || !page || page === "isapre") return stopGoogle();
  if (current === page) return;
  const fields = {
    page_location: location.origin + location.pathname,
    page_title: page, page_referrer: "", send_page_view: false,
    allow_google_signals: false, allow_ad_personalization_signals: false,
    cookie_prefix: "ispga", cookie_domain: "none", cookie_expires: 15552000,
  };
  Reflect.set(window, `ga-disable-${id}`, false);
  // The tag can initialize its destination on the js command, before config.
  // Set page privacy and disable automatic views before that first command.
  tag("set", fields);
  if (!loaded) {
    tag("consent", "default", { analytics_storage: "granted", ad_storage: "denied",
      ad_personalization: "denied", ad_user_data: "denied" });
    tag("js", new Date());
    tag("config", id, fields);
    const script = document.createElement("script");
    script.async = true;
    script.referrerPolicy = "no-referrer";
    script.src = "https://www.googletagmanager.com/gtag/js?id=" + id;
    document.head.appendChild(script);
    loaded = true;
  }
  current = page;
  trackGoogle("PageView");
}

export function trackGoogle(event: JourneyEvent) {
  if (!current || !Object.hasOwn(events, event) || !permitted() || current !== getJourneyPage(location.pathname)) return;
  const fields = { send_to: id, page_title: current,
    page_location: location.origin + location.pathname, page_referrer: "" };
  tag("event", events[event as keyof typeof events], fields);
  if (event === "PageView" && getSession("ga")?.firstView) {
    tag("event", "unique_page_view", { ...fields });
  }
}
