import { prisma } from "@/lib/prisma";
import { handleJourneyPost } from "@/lib/analytics/journey-endpoint";

export async function POST(request: Request) {
  return handleJourneyPost(request, (event) => prisma.websiteJourneyEvent.upsert({
    where: { id: event.id },
    create: event,
    update: {},
  }));
}
