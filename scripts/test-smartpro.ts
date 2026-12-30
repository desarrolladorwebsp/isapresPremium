import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { journeyEvents, isJourneyId } from "../lib/analytics/journey";
import { smartProRecords, forwardToSmartPro, smartProEnabled } from "../lib/analytics/smartpro";

async function run() {
  const sessionId = randomUUID();
  const secret = "sk_test_" + randomUUID();
  const view = {
    event: "PageView",
    sessionId,
    id: randomUUID(),
    page: "quote",
    source: "google_ads",
    extra: "PRIVATE",
  } as const;
  const cookie =
    "isp_journey_session=" + sessionId + ".direct; isp_journey_consent=analytics; isp_smartpro_v1=allowed";
  const origin = "http://127.0.0.1:3228";
  const headers = new Headers({ cookie, origin });
  const rows = smartProRecords(headers, view, secret, false);
  assert.equal(rows.length, 1);
  const [row] = rows;
  assert.deepEqual(Object.keys(row).sort(), ["channel", "id", "name", "path", "sessionId", "visitorId"]);
  assert.equal(row.channel, "paid");
  assert.equal(row.path, "/cotizar");
  assert.equal(row.name, "page_view");
  assert.ok([row.sessionId, row.visitorId, row.id].every(isJourneyId));
  assert.equal(new Set([row.sessionId, row.visitorId, row.id, sessionId, view.id]).size, 5);
  assert.equal(JSON.stringify(row).includes(view.extra), false);
  for (const bad of [
    cookie.replace("analytics", "denied"),
    cookie.replace("allowed", "off"),
    cookie.split("; isp_smartpro")[0],
    cookie.replace(sessionId, randomUUID()),
    "",
  ]) {
    assert.deepEqual(smartProRecords(new Headers({ origin, cookie: bad }), view, secret, false), []);
  }
  for (const bad of [
    new Headers({ cookie }),
    new Headers({ cookie, origin: "https://example.test" }),
    new Headers({ cookie, origin, "sec-fetch-site": "cross-site" }),
  ]) {
    assert.deepEqual(smartProRecords(bad, view, secret, false), []);
  }
  for (const event of journeyEvents) {
    const result = smartProRecords(headers, { ...view, event }, secret, false);
    assert.equal(result.length, ["Lead", "CrmError"].includes(event) ? 0 : 1);
    if (event === "FormSubmitted") assert.equal(result[0].name, "form_attempt");
    assert.ok(!result.some((r) => ["form_submitted", "lead"].includes(r.name)));
  }
  const saved = { ...view, event: "Lead", id: "lead:quote:" + sessionId };
  const confirmed = smartProRecords(headers, saved, secret, true);
  assert.deepEqual(
    confirmed.map((r) => r.name),
    ["form_submitted", "lead"],
  );
  assert.notEqual(confirmed[0].id, confirmed[1].id);
  assert.deepEqual(smartProRecords(headers, saved, secret, true), confirmed);
  assert.deepEqual(smartProRecords(headers, saved, secret, false), []);
  assert.deepEqual(smartProRecords(headers, { ...saved, page: "home" }, secret, true), []);
  assert.deepEqual(
    smartProRecords(headers, { ...view, event: "CrmError" }, secret, true).map((r) => r.name),
    ["form_error"],
  );

  const env = { ...process.env };
  const previous = globalThis.fetch;
  const requests: string[] = [];
  try {
    Object.assign(process.env, {
      NODE_ENV: "development",
      APP_ENV: "development",
      NEXT_PUBLIC_SMARTPRO_LOCAL_PILOT: "1",
      SMARTPRO_ANALYTICS_SECRET: secret,
    });
    delete process.env.VERCEL;
    assert.ok(smartProEnabled());
    globalThis.fetch = async (url, init) => {
      const h = new Headers(init?.headers);
      const path = new URL(String(url)).pathname;
      const hash = createHash("sha256").update(String(init?.body)).digest("hex");
      const message = ["v1", h.get("X-SmartPro-Timestamp"), "POST", path, hash].join("\n");
      assert.equal(String(url), "http://127.0.0.1:3227" + path);
      assert.equal(h.get("Authorization"), "Bearer " + secret);
      assert.equal(h.get("X-SmartPro-Site"), "isaprespremium.test");
      assert.equal(h.get("Idempotency-Key"), hash);
      assert.equal(
        h.get("X-SmartPro-Signature"),
        "v1=" + createHmac("sha256", secret).update(message).digest("hex"),
      );
      requests.push(path);
      return Response.json({ data: { accepted: 1 } }, { status: requests.length === 1 ? 503 : 200 });
    };
    await forwardToSmartPro(headers, view);
    await forwardToSmartPro(headers, saved, true);
    assert.deepEqual(
      requests,
      ["events", "events", "events", "conversions"].map((p) => "/api/v1/analytics/" + p),
    );
    for (const [key, value] of Object.entries({
      NODE_ENV: "production",
      VERCEL: "1",
      APP_ENV: "production",
      SMARTPRO_ANALYTICS_SECRET: "sk_live_invalid",
      NEXT_PUBLIC_SMARTPRO_LOCAL_PILOT: "0",
    })) {
      const prior = process.env[key];
      process.env[key] = value;
      assert.equal(smartProEnabled(), false);
      await forwardToSmartPro(headers, view);
      if (prior === undefined) delete process.env[key];
      else process.env[key] = prior;
    }
    assert.equal(requests.length, 4);
    const liveKey = "sk_live_" + "x".repeat(43);
    Object.assign(process.env, {
      NODE_ENV: "production",
      VERCEL: "1",
      VERCEL_ENV: "preview",
      SMARTPRO_ANALYTICS_SECRET: liveKey,
    });
    assert.equal(smartProEnabled(), false);
    process.env.VERCEL_ENV = "production";
    assert.equal(smartProEnabled(), true);
    const liveHeaders = new Headers({ origin: "https://isaprespremium.cl", cookie });
    let sent = 0;
    globalThis.fetch = async (url, init) => {
      const h = new Headers(init?.headers);
      assert.equal(String(url), "https://smartpro.cl/api/v1/analytics/events");
      assert.equal(h.get("X-SmartPro-Site"), "isaprespremium.cl");
      assert.equal(h.get("Authorization"), "Bearer " + liveKey);
      assert.equal(h.has("cookie"), false);
      sent++;
      return Response.json({ data: { accepted: 1 } });
    };
    await forwardToSmartPro(headers, view);
    await forwardToSmartPro(
      new Headers({ origin: "https://isaprespremium.cl", cookie: cookie.replace("allowed", "off") }),
      view,
    );
    assert.equal(sent, 0);
    await forwardToSmartPro(liveHeaders, view);
    assert.equal(sent, 1);
  } finally {
    globalThis.fetch = previous;
    process.env = env;
  }
  console.log(
    "SmartPro OK · consentimiento, datos mínimos, origen, firma, reintento, conversiones y aislamiento de entornos",
  );
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
