import { z } from "zod";
import { enforcePublicPostGuard } from "@/lib/security/public-post-guard";
import { hasJourneyConsent } from "./journey";
import { publicJourneyEventSchema } from "./journey-schema";

type PublicJourneyEvent = z.infer<typeof publicJourneyEventSchema>;

export async function handleJourneyPost(
  request: Request,
  persist: (event: PublicJourneyEvent) => Promise<unknown>,
) {
  if (!hasJourneyConsent(request.headers.get("cookie") ?? "")) return new Response(null, { status: 204 });
  const blocked = enforcePublicPostGuard(request, "journey");
  if (blocked) return blocked;
  try {
    const raw = await request.text();
    if (raw.length > 1000) return new Response(null, { status: 413 });
    let body: unknown;
    try { body = JSON.parse(raw); } catch { return new Response(null, { status: 400 }); }
    const parsed = publicJourneyEventSchema.safeParse(body);
    if (!parsed.success) return new Response(null, { status: 400 });
    await persist(parsed.data);
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 503 });
  }
}
