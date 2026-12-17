import { confirmZoomAttendance } from "@/lib/zoom/reminders";

export async function POST(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return Response.json({ confirmed: false }, { status: 415 });
  }
  const body = await request.json().catch(() => null);
  if (typeof body?.token !== "string" || body.token.length > 108) {
    return Response.json({ confirmed: false }, { status: 400 });
  }
  try {
    const startsAt = await confirmZoomAttendance(body.token);
    if (!startsAt) return Response.json({ confirmed: false }, { status: 410 });
    return Response.json({ confirmed: true, startsAt: startsAt.toISOString() });
  } catch {
    return Response.json({ confirmed: false }, { status: 503 });
  }
}
