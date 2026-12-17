import { timingSafeEqual } from "node:crypto";

export async function runZoomCron(request: Request, job: () => Promise<unknown>) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return Response.json({ error: "Cron no configurado." }, { status: 503 });
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(request.headers.get("authorization") ?? "");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return Response.json({ error: "No autorizado." }, { status: 401 });
  }
  const stats = await job();
  return Response.json(stats, { headers: { "Cache-Control": "no-store" } });
}
