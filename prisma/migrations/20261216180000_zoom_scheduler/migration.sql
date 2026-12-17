ALTER TABLE "zoom_meetings"
  ADD COLUMN IF NOT EXISTS "scheduled_by_id" TEXT,
  ADD COLUMN IF NOT EXISTS "scheduled_by_name" TEXT;
