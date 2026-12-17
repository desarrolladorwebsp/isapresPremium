BEGIN;

DO $$ BEGIN
  CREATE TYPE "ZoomMeetingStatus" AS ENUM ('CREATING', 'SCHEDULED', 'CANCELED', 'COMPLETED', 'FAILED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "zoom_meetings" (
    "id" TEXT NOT NULL,
    "client_id" TEXT NOT NULL,
    "team" "CalendlyTeam" NOT NULL,
    "account_id" TEXT NOT NULL,
    "host_user" TEXT NOT NULL,
    "meeting_id" TEXT,
    "join_url" TEXT,
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3) NOT NULL,
    "status" "ZoomMeetingStatus" NOT NULL DEFAULT 'CREATING',
    "redirect_target_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "zoom_meetings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "zoom_meetings_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "zoom_meetings_client_id_status_idx" ON "zoom_meetings"("client_id", "status");
CREATE INDEX IF NOT EXISTS "zoom_meetings_team_starts_at_ends_at_idx" ON "zoom_meetings"("team", "starts_at", "ends_at");
CREATE UNIQUE INDEX IF NOT EXISTS "zoom_meetings_account_id_meeting_id_key" ON "zoom_meetings"("account_id", "meeting_id");
CREATE UNIQUE INDEX IF NOT EXISTS "zoom_meetings_one_active_per_client_idx"
  ON "zoom_meetings"("client_id") WHERE "status" IN ('CREATING', 'SCHEDULED');

COMMIT;
