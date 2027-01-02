"use client";

import { getSession } from "./journey-session";

import { readJourneyConsent } from "./journey-client";

const pixelId = process.env.NEXT_PUBLIC_META_PIXEL_ID?.trim() ?? "";
const approved = new Set(
  (process.env.NEXT_PUBLIC_META_PIXEL_APPROVED_PATHS ?? "").split(",").map((value) => value.trim()),
);
const supported = new Set(["/", "/nosotros", "/empresas", "/respaldo-legal"]);
const approvedEvents = new Set(
  (process.env.NEXT_PUBLIC_META_PIXEL_APPROVED_EVENTS ?? "").split(",").map((value) => value.trim()),
);

type PixelFunction = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue: unknown[][];
  push: PixelFunction;
  loaded: boolean;
  version: string;
};

type PixelWindow = Window & { fbq?: PixelFunction; _fbq?: PixelFunction };
let active = false;
let activeDocumentUrl: string | null = null;

export function metaPixelAvailable() {
  return /^\d{5,25}$/.test(pixelId) && approvedEvents.has("PageView") &&
    [...approved].some((path) => supported.has(path));
}

function eligibleDocument() {
  if (!metaPixelAvailable() || window.top !== window || readJourneyConsent() !== "marketing") return false;
  if (!supported.has(location.pathname) || !approved.has(location.pathname)) return false;
  if (location.hash) return false;
  // Preserve a Meta click ID and controlled campaign IDs; reject arbitrary values.
  const query = new URLSearchParams(location.search);
  for (const [key, value] of query) {
    if (key === "fbclid" && /^[a-zA-Z0-9_-]{8,512}$/.test(value)) continue;
    if (key === "utm_source" && /^(facebook|instagram|meta|fb|ig)$/i.test(value)) continue;
    if (key === "utm_medium" && /^(paid_social|social|cpc|paid)$/i.test(value)) continue;
    if (["utm_campaign", "utm_id", "utm_content", "utm_term"].includes(key) && /^\d{1,30}$/.test(value)) continue;
    return false;
  }
  const navigation = performance.getEntriesByType("navigation")[0];
  if (!navigation || navigation.name !== location.href) return false;
  if (document.referrer) {
    try {
      const referrer = new URL(document.referrer);
      // In particular, never load following a cotizador URL or other deep link.
      if (referrer.search || referrer.hash ||
          (referrer.origin === location.origin && (!supported.has(referrer.pathname) || !approved.has(referrer.pathname)))) return false;
    } catch { return false; }
  }
  return true;
}

export function startMetaPixel() {
  if (active || !eligibleDocument()) return false;
  const browser = window as PixelWindow;
  if (browser.fbq) return false;

  const fbq = ((...args: unknown[]) => {
    if (fbq.callMethod) fbq.callMethod(...args);
    else fbq.queue.push(args);
  }) as PixelFunction;
  fbq.queue = [];
  fbq.push = fbq;
  fbq.loaded = true;
  fbq.version = "2.0";
  browser.fbq = browser._fbq = fbq;

  // Meta's automatic configuration is disabled; no advanced matching parameters.
  fbq("set", "autoConfig", false, pixelId);
  fbq("init", pixelId);
  fbq("consent", "grant");
  if (getSession("meta")?.firstView) fbq("track", "PageView");
  if (location.pathname !== "/" && approvedEvents.has("ViewContent")) {
    fbq("track", "ViewContent");
  }

  const script = document.createElement("script");
  script.async = true;
  script.src = "https://connect.facebook.net/en_US/fbevents.js";
  script.referrerPolicy = "no-referrer";
  document.head.appendChild(script);

  active = true;
  activeDocumentUrl = location.href;
  return true;
}

export function stopMetaPixel() {
  if (!active) return false;
  (window as PixelWindow).fbq?.("consent", "revoke");
  active = false;
  activeDocumentUrl = null;
  return true;
}

// Isolate the pixel to the approved marketing document.
export function metaPixelIsActive() {
  return active;
}

// Confirm the active document has not changed before React handles a route update.
export function isMetaDocumentCurrent() {
  return active && activeDocumentUrl === location.href;
}

type MetaAction = "Contact" | "QuoteClick" | "FormStart" | "Lead";

export function trackMetaAction(action: MetaAction) {
  if (!isMetaDocumentCurrent() || !approvedEvents.has(action) ||
      readJourneyConsent() !== "marketing") return;
  const isFormAction = action === "FormStart" || action === "Lead";
  if (isFormAction && location.pathname !== "/") return;
  const command = action === "QuoteClick" || action === "FormStart" ? "trackCustom" : "track";
  try {
    (window as PixelWindow).fbq?.(command, action);
  } catch {
    // A blocked analytics script must not interrupt navigation or a successful form.
  }
}
