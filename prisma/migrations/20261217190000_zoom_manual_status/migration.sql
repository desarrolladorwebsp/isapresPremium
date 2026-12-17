ALTER TYPE "ZoomMeetingStatus" ADD VALUE IF NOT EXISTS 'NO_SHOW';
ALTER TABLE "zoom_meetings" ADD COLUMN IF NOT EXISTS "manual_confirmed_at" TIMESTAMP(3);
