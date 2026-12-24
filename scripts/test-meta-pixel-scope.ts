import assert from "node:assert/strict";

async function run() {
  process.env.NEXT_PUBLIC_META_PIXEL_ID = "123456789012345";
  process.env.NEXT_PUBLIC_META_PIXEL_APPROVED_PATHS = "/nosotros,/cotizador";
  process.env.NEXT_PUBLIC_META_PIXEL_APPROVED_EVENTS = "PageView,ViewContent,Contact";

  const browser = {} as { top?: unknown; fbq?: { queue: unknown[][] } };
  browser.top = browser;
  let page = new URL("https://isaprespremium.cl/cotizador");
  const scripts: { src?: string }[] = [];
  const locationProps = { get href() { return page.href; }, get pathname() { return page.pathname; },
    get search() { return page.search; }, get hash() { return page.hash; } };
  const fakeDocument = {
    referrer: "",
    createElement: () => ({}),
    head: { appendChild: (script: { src?: string }) => scripts.push(script) },
  };
  Object.defineProperties(globalThis, {
    window: { value: browser, configurable: true },
    location: { value: locationProps, configurable: true },
    document: { value: fakeDocument, configurable: true },
    performance: { value: { getEntriesByType: () => [{ name: page.href }] }, configurable: true },
  });
  const pixel = await import("../lib/analytics/meta-pixel");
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
  pixel.trackMetaContact();
  assert(browser.fbq?.queue.some((entry) => entry[0] === "track" && entry[1] === "Contact"));
  assert.equal(pixel.stopMetaPixel(), true);
  assert(browser.fbq?.queue.some((entry) => entry[0] === "consent" && entry[1] === "revoke"));
  console.log("Meta Pixel: route, parameters, referrer, iframe and revocation checks passed (no network)");
}
void run().catch((error) => { console.error(error); process.exitCode = 1; });
