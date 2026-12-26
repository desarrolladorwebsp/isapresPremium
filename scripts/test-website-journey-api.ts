import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { handleJourneyPost } from "../lib/analytics/journey-endpoint";

async function run() {
  const sessionId = randomUUID();
  const event = { id: randomUUID(), sessionId, event: "PageView", page: "home", source: "direct" };
  const writes: unknown[] = [];
  const POST = (req: Request) => handleJourneyPost(req, async (input) => { writes.push(input); });
  function request(body: unknown, consent = "analytics", origin = "https://isaprespremium.cl") {
    return new Request("https://isaprespremium.cl/api/journey", {
      method: "POST",
      headers: {
        "Content-Type": "application/json", origin, cookie: `isp_journey_consent=${consent}`,
      },
      body: JSON.stringify(body),
    });
  }
  assert.equal((await POST(request(event, "denied"))).status, 204);
  assert.equal(writes.length, 0);
  assert.equal((await POST(request(event, "analytics", "https://untrusted.example"))).status, 403);
  for (const eventName of ["Lead", "CrmError"]) {
    assert.equal((await POST(request({ ...event, event: eventName }))).status, 400);
  }
  assert.equal((await POST(request({ ...event, rut: "12345678-9" }))).status, 400);
  assert.equal(writes.length, 0);
  assert.equal((await POST(request(event))).status, 204);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0], event);
  console.log("Journey API: consent, origin, payload, Lead restriction and accepted write verified with mock");
}

void run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
