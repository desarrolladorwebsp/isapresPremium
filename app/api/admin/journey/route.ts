import { requireAdminSession } from "@/lib/auth/require-auth";
import { apiErrorResponse } from "@/lib/api/api-error";
import { prisma } from "@/lib/prisma";

export async function GET(request: Request) {
  try {
    await requireAdminSession(request);
    const days = Number(new URL(request.url).searchParams.get("days") ?? "30");
    if (!Number.isInteger(days) || days < 1 || days > 90) {
      return Response.json({ error: "El período debe ser de 1 a 90 días." }, { status: 400 });
    }
    const since = new Date(Date.now() - days * 86400000);
    const events = await prisma.$queryRaw<
      { event: string; page: string; form: string | null; events: number; sessions: number }[]
    >`
      SELECT event, page, form, COUNT(*)::int AS events,
        COUNT(DISTINCT session_id)::int AS sessions
      FROM website_journey_events WHERE created_at >= ${since}
      GROUP BY event, page, form ORDER BY event, page, form
    `;
    const [totals] = await prisma.$queryRaw<{ sessions: number; convertedSessions: number }[]>`
      SELECT COUNT(DISTINCT session_id)::int AS sessions,
        COUNT(DISTINCT session_id) FILTER (WHERE event = 'Lead')::int AS "convertedSessions"
      FROM website_journey_events WHERE created_at >= ${since}
    `;
    const sources = await prisma.$queryRaw<
      { source: string; sessions: number; convertedSessions: number }[]
    >`
      WITH sessions AS (
        SELECT session_id,
          COALESCE((array_agg(source ORDER BY created_at) FILTER (WHERE source IS NOT NULL))[1], 'unknown') AS source,
          BOOL_OR(event = 'Lead') AS converted
        FROM website_journey_events WHERE created_at >= ${since}
        GROUP BY session_id
      )
      SELECT source, COUNT(*)::int AS sessions,
        COUNT(*) FILTER (WHERE converted)::int AS "convertedSessions"
      FROM sessions GROUP BY source ORDER BY sessions DESC
    `;
    return Response.json({ since, days, ...totals, events, sources }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    const { body, status } = apiErrorResponse(error);
    return Response.json(body, { status });
  }
}
