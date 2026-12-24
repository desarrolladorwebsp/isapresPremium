import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { CONSENT_COOKIE, getJourneyPage, hasJourneyConsent, confirmedJourneyLead, SESSION_HEADER } from "../lib/analytics/journey";
import { publicJourneyEventSchema } from "../lib/analytics/journey-schema";
import { journeyRequestHeaders, trackJourney } from "../lib/analytics/journey-client";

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

const storage = new Map<string, string>();
const fakeDocument = { cookie: "", referrer: "https://www.facebook.com/?person=secret" };
const fakeWindow = {} as { top?: unknown };
fakeWindow.top = fakeWindow;
const trackingRequests: { url: string; body: Record<string, unknown>; options: RequestInit }[] = [];
Object.defineProperties(globalThis, {
  window: { value: fakeWindow, configurable: true },
  document: { value: fakeDocument, configurable: true },
  location: { value: new URL("https://isaprespremium.cl/?renta=123456&email=person@example.com&utm_source=facebook"), configurable: true },
  sessionStorage: { value: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  }, configurable: true },
  fetch: { value: async (url: string, options: RequestInit) => {
    trackingRequests.push({ url, body: JSON.parse(String(options.body)), options });
    return new Response(null, { status: 204 });
  }, configurable: true },
});

trackJourney("PageView");
assert.equal(trackingRequests.length, 0);
fakeDocument.cookie = `${CONSENT_COOKIE}=denied`;
trackJourney("FormStart", "home");
assert.deepEqual(journeyRequestHeaders(), {});
assert.equal(trackingRequests.length, 0);
fakeDocument.cookie = `${CONSENT_COOKIE}=analytics`;
trackJourney("PageView");
trackJourney("FormStart", "home");
assert.equal(trackingRequests.length, 2);
assert.equal(trackingRequests[0].body.sessionId, trackingRequests[1].body.sessionId);
assert.equal(trackingRequests[0].body.source, "social");
assert.equal(trackingRequests[0].options.referrerPolicy, "origin");
assert.equal(journeyRequestHeaders()["x-journey-session"], trackingRequests[0].body.sessionId);
assert(!JSON.stringify(trackingRequests).includes("person@example.com"));
assert(!JSON.stringify(trackingRequests).includes("123456"));
fakeWindow.top = {};
trackJourney("FormSubmitted", "home");
assert.equal(trackingRequests.length, 2, "Embedded forms must not be measured");
console.log("Website journey: consent, session, source, payload privacy and event allowlist OK");
