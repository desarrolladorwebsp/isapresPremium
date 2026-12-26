import { Prisma } from "@prisma/client";
import type { JourneyForm, JourneyEvent } from "./journey";
import { SESSION_IDLE_MS } from "./journey";

const stages: Record<JourneyForm, JourneyEvent[]> = {
  home: ["PageView", "FormStart", "FormStep1Completed", "FormStep2Completed", "FormSubmitted", "Lead"],
  quote: ["PageView", "PlanRequestOpened", "FormStart", "FormSubmitted", "Lead"],
};

export type FunnelRow = {
  page: JourneyForm;
  event: JourneyEvent;
  sessions: number;
  abandoned: number;
  pending: number;
  advanced: number;
  medianSeconds: number | null;
};

// Use first occurrences for elapsed times. Count a loss only at the furthest
// milestone of an expired session, even after retries or a skipped stage.
export function funnelQuery(since: Date, now: Date) {
  const expiredBefore = new Date(now.getTime() - SESSION_IDLE_MS);
  const rows = Object.entries(stages).flatMap(([page, events]) =>
    events.map((event, position) => Prisma.sql`(${page}::text, ${event}::text, ${position}::int)`),
  );
  return Prisma.sql`
    WITH stages(page, event, position) AS (VALUES ${Prisma.join(rows)}),
    visits AS (
      SELECT session_id, page, event, created_at,
        MAX(created_at) OVER (PARTITION BY session_id) AS last_seen,
        BOOL_OR(event = 'Lead') OVER (PARTITION BY session_id) AS converted
      FROM website_journey_events
      WHERE created_at >= ${since} AND created_at <= ${now}
    ),
    first_hits AS (
      SELECT session_id, page, event, position, MIN(created_at) AS reached,
        MAX(last_seen) AS last_seen, BOOL_OR(converted) AS converted
      FROM visits JOIN stages USING (page, event)
      GROUP BY session_id, page, event, position
    ),
    steps AS (
      SELECT *,
        LEAD(position) OVER journey AS next_position,
        LEAD(reached) OVER journey AS next_reached
      FROM first_hits
      WINDOW journey AS (PARTITION BY session_id, page ORDER BY position)
    ),
    ranked AS (
      SELECT *, ROW_NUMBER() OVER (
        PARTITION BY session_id ORDER BY (next_position IS NULL) DESC, reached DESC, position DESC, page
      ) AS recency
      FROM steps
    )
    SELECT page, event, COUNT(*)::int AS sessions,
      COUNT(*) FILTER (WHERE next_position IS NOT NULL)::int AS advanced,
      COUNT(*) FILTER (WHERE next_position IS NULL AND recency = 1 AND NOT converted
        AND last_seen <= ${expiredBefore})::int AS abandoned,
      COUNT(*) FILTER (WHERE next_position IS NULL AND recency = 1 AND NOT converted
        AND last_seen > ${expiredBefore})::int AS pending,
      PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM next_reached - reached)::float8)
        FILTER (WHERE next_position = position + 1 AND next_reached >= reached) AS "medianSeconds"
    FROM ranked GROUP BY page, event, position ORDER BY page, position
  `;
}
