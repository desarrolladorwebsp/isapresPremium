import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { CONSENT_COOKIE, getJourneyPage, hasJourneyConsent, confirmedJourneyLead, SESSION_HEADER } from "../lib/analytics/journey";
import { dailyEventSchema, publicJourneyEventSchema } from "../lib/analytics/journey-schema";
import { isNewJourneyVisit, journeyRequestHeaders, trackJourney, writeJourneyConsent } from "../lib/analytics/journey-client";

const id = randomUUID();
const sessionId = randomUUID();
const event = { id, sessionId, event: "FormStart", page: "home", form: "home", source: "social" };
assert(publicJourneyEventSchema.safeParse(event).success);
assert(!publicJourneyEventSchema.safeParse({ ...event, event: "Lead" }).success, "Public endpoint must not accept Lead");
assert(!publicJourneyEventSchema.safeParse({ ...event, email: "ficticio@example.com" }).success);
assert(!publicJourneyEventSchema.safeParse({ ...event, page: "/cotizador?renta=1000000" }).success);
assert(!publicJourneyEventSchema.safeParse({ ...event, sessionId: "123" }).success);
assert.equal(getJourneyPage("/cotizador/ejecutivos"), null);
assert.equal(getJourneyPage("/embed"), null);
assert.equal(getJourneyPage("/isapres/consalud"), "isapre");
assert(!hasJourneyConsent(`${CONSENT_COOKIE}=denied`));
assert(hasJourneyConsent(`other=x; ${CONSENT_COOKIE}=analytics`));
const leadHeaders = new Headers({
  cookie: `${CONSENT_COOKIE}=analytics`, [SESSION_HEADER]: sessionId,
});
assert.equal(confirmedJourneyLead(leadHeaders, "home")?.event, "Lead");
assert.equal(confirmedJourneyLead(leadHeaders, "home")?.id, confirmedJourneyLead(leadHeaders, "home")?.id);
assert.notEqual(confirmedJourneyLead(leadHeaders, "home")?.id, confirmedJourneyLead(leadHeaders, "quote")?.id);
leadHeaders.set("cookie", `${CONSENT_COOKIE}=denied`);
assert.equal(confirmedJourneyLead(leadHeaders, "home"), null);

const origin = "https://isaprespremium.cl";
assert(isNewJourneyVisit("navigate", "", origin));
assert(isNewJourneyVisit("navigate", "https://example.org/", origin));
assert(!isNewJourneyVisit("navigate", origin + "/nosotros", origin));
assert(!isNewJourneyVisit("reload", "", origin));
assert(!isNewJourneyVisit("back_forward", "", origin));
let preference = "";
const cookies = new Map<string, string>();
const fakeDocument = {
  get cookie() { return Array.from(cookies, ([name, value]) => name + "=" + value).join("; "); },
  set cookie(input: string) {
    if (input.startsWith(CONSENT_COOKIE + "=")) preference = input;
    const [name, value] = input.split(";")[0].split("=");
    if (value) cookies.set(name, value);
    else cookies.delete(name);
  },
  referrer: "https://www.facebook.com/?person=secret",
};
const fakeWindow = {} as { top?: unknown };
fakeWindow.top = fakeWindow;
const trackingRequests: { url: string; body: Record<string, unknown>; options: RequestInit }[] = [];
Object.defineProperties(globalThis, {
  window: { value: fakeWindow, configurable: true },
  document: { value: fakeDocument, configurable: true },
  location: { value: new URL("https://isaprespremium.cl/?renta=123456&email=person@example.com&utm_source=facebook"), configurable: true },
  fetch: { value: async (url: string, options: RequestInit) => {
    trackingRequests.push({ url, body: JSON.parse(String(options.body)), options });
    return new Response(null, { status: 204 });
  }, configurable: true },
});

trackJourney("PageView");
const view = trackingRequests.shift()!;
assert.equal(view.url, "/api/journey/count");
assert.deepEqual(view.body, { page: "home", event: "PageView" });
assert.equal(view.options.credentials, "omit");
assert.equal(view.options.referrerPolicy, "no-referrer");
assert(!cookies.has("isp_journey_session"));
fakeDocument.cookie = `${CONSENT_COOKIE}=denied`;
trackJourney("FormStart", "home");
assert.deepEqual(journeyRequestHeaders(), {});
assert.equal(trackingRequests.length, 1);
const start = trackingRequests.shift()!;
assert.deepEqual(start.body, { page: "home", event: "FormStart" });
assert.equal(start.url, "/api/journey/count");
assert.equal(start.options.credentials, "omit");
assert(!cookies.has("isp_journey_session"));
assert(dailyEventSchema.safeParse(start.body).success);
for (const extra of [{ sessionId }, { email: "x" }, { event: "Lead" }, { event: "CrmError" }]) {
  assert(!dailyEventSchema.safeParse({ ...start.body, ...extra }).success);
}
fakeDocument.cookie = `${CONSENT_COOKIE}=analytics`;
trackJourney("PageView");
trackJourney("FormStart", "home");
assert.equal(trackingRequests.length, 4);
assert.equal(trackingRequests.splice(2, 1)[0].url, "/api/journey/count");
assert.equal(trackingRequests.shift()!.url, "/api/journey/count");
assert.equal(trackingRequests.length, 2);
assert.equal(trackingRequests[0].body.sessionId, trackingRequests[1].body.sessionId);
assert.equal(trackingRequests[0].body.source, "facebook");
Object.defineProperty(globalThis, "location", { value: new URL("https://isaprespremium.cl/cotizador") });
assert.equal(journeyRequestHeaders()["x-journey-source"], "facebook");
assert.equal(trackingRequests[0].options.referrerPolicy, "origin");
assert.equal(journeyRequestHeaders()["x-journey-session"], trackingRequests[0].body.sessionId);
assert(!JSON.stringify(trackingRequests).includes("person@example.com"));
assert(!JSON.stringify(trackingRequests).includes("123456"));
fakeWindow.top = {};
trackJourney("FormSubmitted", "home");
assert.equal(trackingRequests.length, 2, "Embedded forms must not be measured");
fakeWindow.top = fakeWindow;
for (const [query, channel] of [
  ["?utm_source=ig&utm_medium=paid_social", "meta_ads"],
  ["?gclid=example", "google_ads"], ["?utm_medium=email", "email"],
  ["?utm_source=google", "search"], ["?utm_source=whatsapp", "whatsapp"],
  ["?fbclid=example", "meta"], ["?utm_source=test", "other_campaign"], ["", "direct"],
]) {
  writeJourneyConsent("marketing");
  assert(preference.includes("Max-Age=15552000"));
  writeJourneyConsent("denied");
  assert(!/Expires|Max-Age/i.test(preference));
  assert(!cookies.has("isp_journey_session"));
  fakeDocument.referrer = "";
  Object.defineProperty(globalThis, "location", { value: new URL("https://isaprespremium.cl/" + query) });
  writeJourneyConsent("analytics");
  assert(preference.includes("Max-Age=15552000"));
  assert.equal(journeyRequestHeaders()["x-journey-source"], channel);
}
console.log("Website journey: consent, session, source, payload privacy and event allowlist OK");
