import { z } from "zod";
import { isJourneyId, journeyEvents, journeyPages, journeySources } from "./journey";

export const publicJourneyEventSchema = z.strictObject({
  id: z.string().refine(isJourneyId),
  sessionId: z.string().refine(isJourneyId),
  event: z.enum(journeyEvents).refine((event) => event !== "Lead" && event !== "CrmError"),
  page: z.enum(journeyPages),
  form: z.enum(["home", "quote"]).optional(),
  source: z.enum(journeySources),
});

export const dailyEventSchema = publicJourneyEventSchema.pick({ event: true, page: true });
