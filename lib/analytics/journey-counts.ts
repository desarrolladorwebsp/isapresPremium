import { Prisma } from "@prisma/client";
import type { JourneyPage, JourneyEvent } from "./journey";

export function incrementDaily(page: JourneyPage, event: JourneyEvent) {
  return Prisma.sql`
    INSERT INTO website_daily_counts (day, page, event, total)
    VALUES ((CURRENT_TIMESTAMP AT TIME ZONE 'America/Santiago')::date, ${page}, ${event}, 1)
    ON CONFLICT (day, page, event) DO UPDATE SET total = website_daily_counts.total + 1
  `;
}

export function dailyTotals(days: number) {
  return Prisma.sql`
    SELECT event, SUM(total)::float8 AS total FROM website_daily_counts
    WHERE day BETWEEN (CURRENT_TIMESTAMP AT TIME ZONE 'America/Santiago')::date - ${days - 1}::int
      AND (CURRENT_TIMESTAMP AT TIME ZONE 'America/Santiago')::date
    GROUP BY event ORDER BY event
  `;
}
