ALTER TABLE "zoom_meetings"
  ADD COLUMN IF NOT EXISTS "reminder_version" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "reminder_sent_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "client_confirmed_at" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "zoom_meetings_status_starts_at_idx"
  ON "zoom_meetings" ("status", "starts_at");
