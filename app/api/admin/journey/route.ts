import { dailyTotals } from "@/lib/analytics/journey-counts";
import { requireAdminSession } from "@/lib/auth/require-auth";
import { apiErrorResponse } from "@/lib/api/api-error";
import { funnelQuery, type FunnelRow } from "@/lib/analytics/journey-funnel";
import { prisma } from "@/lib/prisma";

export async function GET(request: Request) {
  try {
    await requireAdminSession(request);
    const days = Number(new URL(request.url).searchParams.get("days") ?? "30");
    if (!Number.isInteger(days) || days < 1 || days > 90) {
      return Response.json({ error: "El período debe ser de 1 a 90 días." }, { status: 400 });
    }
    const now = new Date();
    const since = new Date(now.getTime() - days * 86400000);
    const totals = await prisma.$queryRaw<{ event: string; total: number }[]>(dailyTotals(days));
    const events = await prisma.$queryRaw<
      { event: string; page: string; form: string | null; events: number; sessions: number }[]
    >`
      SELECT event, page, CASE WHEN event = 'PageView' THEN NULL ELSE form END AS form, COUNT(*)::int AS events,
        COUNT(DISTINCT session_id)::int AS sessions
      FROM website_journey_events WHERE created_at >= ${since} AND created_at <= ${now}
      GROUP BY 1, 2, 3 ORDER BY 1, 2, 3
    `;
    const funnel = await prisma.$queryRaw<FunnelRow[]>(funnelQuery(since, now));
    const sources = await prisma.$queryRaw<
      { source: string; sessions: number; started: number; convertedSessions: number }[]
    >`
      WITH sessions AS (
        SELECT session_id,
          COALESCE((array_agg(source ORDER BY created_at) FILTER (WHERE source IS NOT NULL))[1], 'unknown') AS source,
          BOOL_OR(event = 'FormStart') AS started,
          BOOL_OR(event = 'Lead') AS converted
        FROM website_journey_events WHERE created_at >= ${since} AND created_at <= ${now}
        GROUP BY session_id
      )
      SELECT source, COUNT(*)::int AS sessions,
        COUNT(*) FILTER (WHERE started)::int AS started,
        COUNT(*) FILTER (WHERE converted)::int AS "convertedSessions"
      FROM sessions GROUP BY source ORDER BY sessions DESC
    `;
    const sessions = sources.reduce((sum, row) => sum + row.sessions, 0);
    const convertedSessions = sources.reduce((sum, row) => sum + row.convertedSessions, 0);
    return Response.json({ since, days, totals, sessions, convertedSessions, events, sources, funnel }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    const { body, status } = apiErrorResponse(error);
    return Response.json(body, { status });
  }
}
