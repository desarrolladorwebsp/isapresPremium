import { JourneyTestCookies } from "./journey-test-cookies";
import assert from "node:assert/strict";

async function run() {
  process.env.NEXT_PUBLIC_META_PIXEL_ID = "123456789012345";
  process.env.NEXT_PUBLIC_META_PIXEL_APPROVED_PATHS = "/nosotros,/cotizador,/";
  process.env.NEXT_PUBLIC_META_PIXEL_APPROVED_EVENTS = "PageView,ViewContent,Contact,QuoteClick,FormStart,Lead";

  type Browser = { top?: unknown; fbq?: { queue: unknown[][] } };
  const browser: Browser = {};
  browser.top = browser;
  let page = new URL("https://isaprespremium.cl/cotizador");
  const scripts: { src?: string }[] = [];
  const locationProps = { get href() { return page.href; }, get pathname() { return page.pathname; },
    get search() { return page.search; }, get hash() { return page.hash; } };
  const fakeDocument = Object.assign(new JourneyTestCookies(), {
    referrer: "",
    createElement: () => ({}),
    head: { appendChild: (script: { src?: string }) => scripts.push(script) },
  });
  fakeDocument.cookie = "isp_journey_consent=analytics";
  Object.defineProperties(globalThis, {
    window: { value: browser, configurable: true },
    location: { value: locationProps, configurable: true },
    document: { value: fakeDocument, configurable: true },
    performance: { value: { getEntriesByType: () => [{ name: page.href }] }, configurable: true },
  });
  const pixel = await import("../lib/analytics/meta-pixel");
  page = new URL("https://isaprespremium.cl/nosotros");
  assert.equal(pixel.startMetaPixel(), false, "Analytics-only consent");
  fakeDocument.cookie = "isp_journey_consent=marketing";
  page = new URL("https://isaprespremium.cl/cotizador");
  assert.equal(pixel.startMetaPixel(), false, "Cotizador remains excluded even if configured");
  page = new URL("https://isaprespremium.cl/nosotros?renta=1000000");
  assert.equal(pixel.startMetaPixel(), false);
  page = new URL("https://isaprespremium.cl/nosotros");
  fakeDocument.referrer = "https://isaprespremium.cl/cotizador?rut=12345678-9";
  assert.equal(pixel.startMetaPixel(), false);
  fakeDocument.referrer = "https://www.facebook.com/";
  browser.top = {};
  assert.equal(pixel.startMetaPixel(), false);
  browser.top = browser;
  page = new URL("https://isaprespremium.cl/nosotros?fbclid=example_123456&utm_source=facebook&utm_campaign=12345");
  assert.equal(pixel.startMetaPixel(), true);
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0].src, "https://connect.facebook.net/en_US/fbevents.js");
  assert(browser.fbq?.queue.some((entry) => entry[0] === "set" && entry[1] === "autoConfig" && entry[2] === false));
  assert(browser.fbq?.queue.some((entry) => entry[0] === "track" && entry[1] === "PageView"));
  assert(pixel.stopMetaPixel());
  delete (browser as Browser).fbq;
  assert(pixel.startMetaPixel());
  assert(!(browser as Browser).fbq?.queue.some(entry => entry[1] === "PageView"));
  pixel.trackMetaAction("Contact");
  pixel.trackMetaAction("QuoteClick");
  assert.deepEqual(browser.fbq?.queue.at(-1), ["trackCustom", "QuoteClick"]);
  const before = browser.fbq!.queue.length;
  pixel.trackMetaAction("Lead");
  pixel.trackMetaAction("FormStart");
  fakeDocument.cookie = "isp_journey_consent=denied";
  pixel.trackMetaAction("Contact");
  assert.equal(browser.fbq?.queue.length, before);
  assert(browser.fbq?.queue.some((entry) => entry[0] === "track" && entry[1] === "Contact"));
  assert.equal(pixel.stopMetaPixel(), true);
  assert(browser.fbq?.queue.some((entry) => entry[0] === "consent" && entry[1] === "revoke"));
  fakeDocument.cookie = "isp_journey_consent=marketing";
  delete browser.fbq;
  page = new URL("https://isaprespremium.cl/");
  assert(pixel.startMetaPixel());
  pixel.trackMetaAction("FormStart");
  pixel.trackMetaAction("Lead");
  assert.deepEqual((browser as Browser).fbq?.queue.slice(-2),
    [["trackCustom", "FormStart"], ["track", "Lead"]]);
  assert((browser as Browser).fbq?.queue.some(entry => entry[1] === "PageView"));
  assert(pixel.stopMetaPixel());
  delete browser.fbq;
  fakeDocument.cookie = "isp_journey_session=; Max-Age=0";
  assert(pixel.startMetaPixel());
  assert((browser as Browser).fbq?.queue.some(entry => entry[1] === "PageView"));
  console.log("Meta Pixel: route, parameters, referrer, iframe and revocation checks passed (no network)");
}
void run().catch((error) => { console.error(error); process.exitCode = 1; });
