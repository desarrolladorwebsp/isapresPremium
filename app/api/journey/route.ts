import { after } from "next/server";
import { forwardToSmartPro, smartProEnabled } from "@/lib/analytics/smartpro";
import { prisma } from "@/lib/prisma";
import { handleJourneyPost } from "@/lib/analytics/journey-endpoint";

export async function POST(request: Request) {
  return handleJourneyPost(request, async (event) => {
    const stored = await prisma.websiteJourneyEvent.upsert({
      where: { id: event.id },
      create: event,
      update: {},
    });
    if (smartProEnabled() && stored.sessionId === event.sessionId && stored.event === event.event && stored.page === event.page) {
      const headers = new Headers(request.headers);
      try {
        after(() => forwardToSmartPro(headers, event));
      } catch {
        console.warn("SmartPro: no se pudo programar la medición");
      }
    }
    return stored;
  });
}
