import assert from "node:assert/strict";

async function test() {
  process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID = "G-1234567890";
  const ga = await import("../lib/analytics/google-analytics");
  const browser = { top: null as unknown, dataLayer: [] as IArguments[] };
  browser.top = browser;
  const url = new URL("https://isaprespremium.cl/?email=private#secret");
  const scripts: unknown[] = [];
  const doc = { cookie: "isp_journey_consent=marketing", createElement: () => ({}),
    head: { appendChild: (item: unknown) => scripts.push(item) } };
  Object.assign(globalThis, { window: browser, location: url, document: doc });
  ga.syncGooglePage();
  assert.equal(scripts.length, 0);
  doc.cookie += "; isp_ga4=yes";
  browser.top = {};
  ga.syncGooglePage();
  assert.equal(scripts.length, 0);
  browser.top = browser;
  ga.syncGooglePage();
  ga.syncGooglePage();
  ga.trackGoogle("QuoteClick");
  ga.trackGoogle("PlanPdfView");
  url.pathname = "/cotizador";
  ga.syncGooglePage();
  ga.trackGoogle("Lead");
  for (const path of ["/cotizador/ejecutivos", "/isapres/ejemplo", "/embed"]) {
    url.pathname = path;
    ga.syncGooglePage();
    ga.trackGoogle("Lead");
  }
  url.pathname = "/";
  doc.cookie = "isp_journey_consent=denied; isp_ga4=yes";
  ga.syncGooglePage();
  ga.trackGoogle("Lead");
  assert.equal(scripts.length, 1);
  assert.equal(browser.dataLayer[0][0], "set");
  assert.equal(browser.dataLayer[0][1].send_page_view, false);
  assert.equal(browser.dataLayer.filter(row => row[0] === "config").length, 1);
  assert.deepEqual(browser.dataLayer.filter(row => row[0] === "event").map(row => row[1]),
    ["page_view", "quote_click", "page_view", "generate_lead"]);
  assert.doesNotMatch(JSON.stringify(browser.dataLayer), /private|secret|email|ejecutivos/);
  console.log("GA4 consent, privacy, events and deduplication OK");
}
void test();
