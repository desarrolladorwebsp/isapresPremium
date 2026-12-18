import { ApiError } from "@/lib/api/api-error";
import { isExplicitProductionEnvironment } from "@/lib/db/resolve-database-env.mjs";
import { ZOOM_MEETING_DURATION_MINUTES } from "./schedule";
import type { ZoomAccount } from "./config";

const ZOOM_API = "https://api.zoom.us/v2";
const ZOOM_TOKEN = "https://zoom.us/oauth/token";
const ZOOM_REQUEST_TIMEOUT_MS = 8000;

export const ZOOM_EARLY_JOIN_MS = 5 * 60_000;
export const earlyJoinEnabled = () =>
  process.env.VERCEL_ENV === "production" ||
  (process.env.NODE_ENV !== "production" && process.env.APP_ENV === "development" && !isExplicitProductionEnvironment());

// Some Basic accounts silently replace jbh_time=5 with 0 (any time).
// Keep the meeting locked until the CRM reaches the actual opening time.
function accessSettings(open: boolean) {
  return open
    ? { join_before_host: true, jbh_time: 5, waiting_room: false }
    : { join_before_host: false, waiting_room: true };
}

function canOpenNow(start: Date) {
  return earlyJoinEnabled() && Date.now() >= +start - ZOOM_EARLY_JOIN_MS;
}

// Zoom can interpret fractional seconds as local host time instead of UTC.
function zoomSchedule(startsAt: Date) {
  return {
    start_time: startsAt.toISOString().replace(/\.\d{3}Z$/, "Z"),
    timezone: "America/Santiago",
  };
}

export type RemoteZoomMeeting = {
  id: string;
  startsAt: Date;
  endsAt: Date;
  joinUrl: string;
};

export class ZoomApiError extends ApiError {
  constructor(readonly providerStatus: number, readonly providerCode?: number) {
    super(
      providerStatus === 429
        ? "Zoom limitó temporalmente las solicitudes. Intenta en unos minutos."
        : providerStatus === 401 || providerStatus === 403
          ? "Revisa las credenciales y los permisos de la cuenta Zoom del equipo."
          : "Zoom no pudo confirmar la operación. Consulta el estado de la reunión antes de repetirla.",
      providerStatus === 429 ? 503 : 502,
      "ZOOM_PROVIDER_ERROR",
    );
  }

  get meetingMissing() {
    return this.providerStatus === 404 && this.providerCode === 3001;
  }

  get mayHaveCreatedMeeting() {
    return this.providerStatus >= 500 || this.providerStatus === 408;
  }
}

function parseMeeting(data: Record<string, unknown>): RemoteZoomMeeting {
  const id = typeof data.id === "number" && Number.isSafeInteger(data.id)
    ? String(data.id)
    : data.id;
  const startsAt = new Date(typeof data.start_time === "string" ? data.start_time : "");
  const duration = data.duration;
  const joinUrl = typeof data.join_url === "string" ? URL.parse(data.join_url) : null;
  if (
    typeof id !== "string" || !/^\d+$/.test(id) ||
    !Number.isFinite(startsAt.getTime()) || typeof duration !== "number" || duration <= 0 ||
    !joinUrl || joinUrl.protocol !== "https:" ||
    !(joinUrl.hostname === "zoom.us" || joinUrl.hostname.endsWith(".zoom.us"))
  ) {
    throw new ZoomApiError(502);
  }
  return { id, startsAt, endsAt: new Date(startsAt.getTime() + duration * 60_000), joinUrl: joinUrl.href };
}

export function createZoomApi(account: ZoomAccount, request = fetch) {
  const userPath = `/users/${encodeURIComponent(account.hostUser)}/meetings`;
  let token: string | null = null;

  async function send(url: string, init: RequestInit) {
    let response;
    try {
      response = await request(url, {
        ...init,
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(ZOOM_REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new ZoomApiError(502);
    }
    if (response.status === 204) return {};
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new ZoomApiError(response.status, Number(data?.code));
    if (!data || typeof data !== "object") throw new ZoomApiError(502);
    return data as Record<string, unknown>;
  }

  async function getToken() {
    if (token) return token;
    const data = await send(ZOOM_TOKEN, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${account.clientId}:${account.clientSecret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ grant_type: "account_credentials", account_id: account.accountId }),
    });
    if (typeof data.access_token !== "string" || !data.access_token) throw new ZoomApiError(502);
    token = data.access_token;
    return token;
  }

  async function meetingRequest(path: string, method: string, body?: object) {
    return send(`${ZOOM_API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${await getToken()}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  function meetingPath(id: string) {
    return `/meetings/${encodeURIComponent(id)}`;
  }

  return {
    authenticate: getToken,
    async create(reference: string, startsAt: Date) {
      return parseMeeting(await meetingRequest(userPath, "POST", {
        topic: "Asesoría Isapres Premium",
        agenda: `Referencia CRM ${reference}`,
        type: 2,
        ...zoomSchedule(startsAt),
        duration: ZOOM_MEETING_DURATION_MINUTES,
        ...(earlyJoinEnabled() && { default_password: true }),
        settings: { use_pmi: false, ...accessSettings(canOpenNow(startsAt)) },
      }));
    },
    async read(id: string) {
      return parseMeeting(await meetingRequest(meetingPath(id), "GET"));
    },
    async update(id: string, startsAt: Date) {
      await meetingRequest(meetingPath(id), "PATCH", {
        ...zoomSchedule(startsAt), duration: ZOOM_MEETING_DURATION_MINUTES,
        ...(earlyJoinEnabled() && { settings: accessSettings(canOpenNow(startsAt)) }),
      });
    },
    async setMeetingAccess(id: string, reference: string, startsAt: Date, joinUrl: string, open: boolean) {
      if (!earlyJoinEnabled()) throw new Error("Acceso anticipado desactivado en este entorno.");
      const detail = await meetingRequest(meetingPath(id), "GET");
      const current = parseMeeting(detail);
      if (current.id !== id || detail.agenda !== `Referencia CRM ${reference}` ||
          (open && (current.joinUrl !== joinUrl || +current.startsAt !== +startsAt || !new URL(joinUrl).searchParams.get("pwd")))) {
        throw new Error("No se pudo validar la reserva de Zoom.");
      }
      await meetingRequest(meetingPath(id), "PATCH", { settings: accessSettings(open) });
      const saved = await meetingRequest(meetingPath(id), "GET");
      const settings = saved.settings as Record<string, unknown> | undefined;
      if (settings?.join_before_host !== open || settings.waiting_room !== !open) {
        throw new Error("Zoom no confirmó el acceso de la reunión.");
      }
    },
    async cancel(id: string) {
      await meetingRequest(meetingPath(id), "DELETE");
    },
    async findByReference(reference: string) {
      const matches: string[] = [];
      let pageToken = "";
      do {
        const params = new URLSearchParams({ type: "scheduled", page_size: "100" });
        if (pageToken) params.set("next_page_token", pageToken);
        const page = await meetingRequest(`${userPath}?${params}`, "GET");
        if (!Array.isArray(page.meetings)) throw new ZoomApiError(502);
        for (const meeting of page.meetings) {
          if (meeting.agenda === `Referencia CRM ${reference}`) matches.push(String(meeting.id));
        }
        pageToken = typeof page.next_page_token === "string" ? page.next_page_token : "";
      } while (pageToken);
      if (matches.length > 1) {
        throw new ApiError("Zoom devolvió más de una reunión con la misma referencia. Revisa el portal Zoom.", 409, "ZOOM_DUPLICATE_MEETING");
      }
      return matches[0] ? parseMeeting(await meetingRequest(meetingPath(matches[0]), "GET")) : null;
    },
  };
}
