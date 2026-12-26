import { prisma } from "@/lib/prisma";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { incrementDaily } from "@/lib/analytics/journey-counts";
import { dailyEventSchema } from "@/lib/analytics/journey-schema";

export async function POST(request: Request) {
  const { headers } = request;
  if (headers.get("sec-fetch-site") !== "same-origin" || headers.has("cookie") ||
      headers.get("content-type") !== "application/json") return new Response(null, { status: 403 });
  const length = Number(headers.get("content-length"));
  if (!(length > 0 && length <= 128)) return new Response(null, { status: 413 });
  // One shared budget per instance. Never key these counts by client address.
  if (!checkRateLimit("journey-count", { limit: 3000, windowMs: 60000 }).allowed) {
    return new Response(null, { status: 429 });
  }
  const parsed = dailyEventSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return new Response(null, { status: 400 });
  try {
    await prisma.$executeRaw(incrementDaily(parsed.data.page, parsed.data.event));
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 503 });
  }
}
