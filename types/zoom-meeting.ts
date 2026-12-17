import type { CalendlyTeamId } from "@/lib/calendly/labels";

export type ZoomEmailStatus = "sent" | "failed" | "skipped" | "invalid" | "simulated";

export type ZoomMeetingRecord = {
  id: string;
  team: CalendlyTeamId;
  startsAt: string;
  endsAt: string;
  status: "CREATING" | "SCHEDULED" | "CANCELED" | "COMPLETED" | "NO_SHOW" | "FAILED";
  joinUrl: string | null;
  pendingRedirect: boolean;
};

export type ZoomMeetingOptions = {
  enabled: boolean;
  teams: { id: CalendlyTeamId; label: string; ready: boolean }[];
  meeting: ZoomMeetingRecord | null;
  legacyPending: boolean;
};
