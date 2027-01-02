"use client";

import {
  getJourneyPage, hasJourneyConsent, isJourneyId, journeySources, SESSION_IDLE_MS,
  type JourneySource,
} from "./journey";

const SESSION_KEY = "isp_journey_session";

function setSessionCookie(value: string, seconds: number) {
  document.cookie = `${SESSION_KEY}=${value}; Path=/; Max-Age=${seconds}; SameSite=Lax` +
    (location.protocol === "https:" ? "; Secure" : "");
}

export function clearSession() {
  setSessionCookie("", 0);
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

// Share the existing 30-minute session across tabs. Only mark a page when
// that destination is eligible. Never store a URL or send these flags to tags.
export function getSession(destination?: "ga" | "meta") {
  if (typeof window === "undefined" || window.top !== window ||
      !hasJourneyConsent(document.cookie)) return null;
  const page = getJourneyPage(location.pathname);
  if (!page) return null;
  try {
    // The public cotizador opens in a new tab. Keep first-touch attribution
    // across tabs without putting any tracking identifiers into links.
    const raw = document.cookie.split(";").map(part => part.trim())
      .find(part => part.startsWith(SESSION_KEY + "="))?.slice(SESSION_KEY.length + 1);
    const [storedId, storedSource, ...markers] = (raw ?? "").split(".");
    const source = journeySources.find(value => value === storedSource);
    const session = isJourneyId(storedId) && source
      ? { id: storedId, source }
      : { id: crypto.randomUUID(), source: getSource() };
    const seen = new Set(session.id === storedId
      ? markers.filter(key => /^(ga|meta)-(home|about|companies|legal|quote)$/.test(key))
      : []);
    const key = destination && destination + "-" + page;
    const firstView = !!key && !seen.has(key);
    if (key) seen.add(key);
    setSessionCookie([session.id, session.source, ...seen].join("."), SESSION_IDLE_MS / 1000);
    return { ...session, firstView };
  } catch {
    return null;
  }
}
