import { NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, apiErrorResponse } from "@/lib/api/api-error";
import { requireAdminSession } from "@/lib/auth/require-auth";
import { dailyMeetingsPdf } from "@/lib/executive/daily-meetings";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  try {
    await requireAdminSession(request);
    const dates = new URL(request.url).searchParams.getAll("date");
    const date = z.iso.date().safeParse(dates[0]);
    if (dates.length !== 1 || !date.success || date.data < "1900-01-01" || date.data > "9999-12-30") {
      throw new ApiError("Selecciona una fecha válida.", 400, "INVALID_DATE");
    }

    const pdf = await dailyMeetingsPdf(date.data);
    if (!pdf) return new Response(null, { status: 204, headers });
    return new Response(pdf, {
      headers: {
        ...headers,
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="reuniones-${date.data}.pdf"`,
      },
    });
  } catch (error) {
    const { body, status } = apiErrorResponse(error);
    return NextResponse.json(body, { status, headers });
  }
}
