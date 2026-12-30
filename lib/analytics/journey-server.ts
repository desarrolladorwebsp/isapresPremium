import { forwardToSmartPro } from "./smartpro";
import { incrementDaily } from "./journey-counts";
import { after } from "next/server";
import { prisma } from "@/lib/prisma";
import { confirmedJourneyLead, type JourneyForm } from "./journey";

export function scheduleJourneyResult(request: Request, form: JourneyForm, saved: boolean) {
  const lead = confirmedJourneyLead(request.headers, form);

  // A failed attempt may be followed by a successful retry in the same session.
  const result = saved || !lead ? lead : { ...lead, id: crypto.randomUUID(), event: "CrmError" };
  try {
    after(async () => {
      try {
        await prisma.$executeRaw(incrementDaily(form, saved ? "Lead" : "CrmError"));
      } catch {
        console.error("Website journey: daily count unavailable");
      }
      if (!result) return;
      try {
        await prisma.websiteJourneyEvent.upsert({
          where: { id: result.id },
          create: result,
          update: {},
        });
      } catch {
        console.error("Website journey: could not record CRM outcome");
      }
      await forwardToSmartPro(request.headers, result, true);
    });
  } catch {
    // Analytics must never fail a previously accepted commercial request.
    console.error("Website journey: could not schedule CRM outcome");
  }
}
