CREATE TABLE IF NOT EXISTS "website_journey_events" (
    "id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "page" TEXT NOT NULL,
    "form" TEXT,
    "source" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "website_journey_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "website_journey_events_created_at_idx" ON "website_journey_events"("created_at");
CREATE INDEX IF NOT EXISTS "website_journey_events_session_id_created_at_idx" ON "website_journey_events"("session_id", "created_at");
