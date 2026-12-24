import { after } from "next/server";
import { prisma } from "@/lib/prisma";
import { confirmedJourneyLead, type JourneyForm } from "./journey";

export function scheduleJourneyLead(request: Request, form: JourneyForm) {
  const lead = confirmedJourneyLead(request.headers, form);
  if (!lead) return;
  // Count a converted session once per form. Never use CRM/customer identifiers.
  try {
    after(async () => {
      try {
        await prisma.websiteJourneyEvent.upsert({
          where: { id: lead.id },
          create: lead,
          update: {},
        });
      } catch {
        console.error("Website journey: could not record confirmed lead");
      }
    });
  } catch {
    // Analytics must never fail a previously accepted commercial request.
    console.error("Website journey: could not schedule confirmed lead");
  }
}
