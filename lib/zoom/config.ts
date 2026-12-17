import { ApiError } from "@/lib/api/api-error";
import { CALENDLY_TEAM_IDS, CALENDLY_TEAM_LABELS, type CalendlyTeamId } from "@/lib/calendly/labels";

export type ZoomTeam = CalendlyTeamId;
export type ZoomAccount = {
  team: ZoomTeam;
  accountId: string;
  clientId: string;
  clientSecret: string;
  hostUser: string;
};

export function isDirectZoomEnabled() {
  return process.env.ZOOM_DIRECT_ENABLED === "true";
}

function readZoomAccount(team: ZoomTeam): ZoomAccount | null {
  const env = (key: string) => process.env[`ZOOM_${team}_${key}`]?.trim();
  const accountId = env("ACCOUNT_ID");
  const clientId = env("CLIENT_ID");
  const clientSecret = env("CLIENT_SECRET");
  const hostUser = env("HOST_USER");
  if (!accountId || !clientId || !clientSecret || !hostUser) return null;
  return { team, accountId, clientId, clientSecret, hostUser };
}

export function getZoomAccount(team: ZoomTeam): ZoomAccount {
  const account = readZoomAccount(team);
  if (!account) {
    throw new ApiError(`${CALENDLY_TEAM_LABELS[team]} todavía no tiene una cuenta Zoom configurada.`, 503, "ZOOM_ACCOUNT_MISSING");
  }
  const duplicate = CALENDLY_TEAM_IDS.some((other) => {
    if (other === team) return false;
    const otherAccount = readZoomAccount(other);
    return otherAccount?.accountId === account.accountId ||
      otherAccount?.hostUser.toLowerCase() === account.hostUser.toLowerCase();
  });
  if (duplicate) {
    throw new ApiError("Configura una cuenta y un anfitrión de Zoom distintos por equipo.", 503, "ZOOM_DUPLICATE_ACCOUNT");
  }
  return account;
}

export function listZoomTeams() {
  return CALENDLY_TEAM_IDS.map((id) => ({
    id,
    label: CALENDLY_TEAM_LABELS[id],
    ready: Boolean(readZoomAccount(id)),
  }));
}
