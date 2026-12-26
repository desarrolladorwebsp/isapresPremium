CREATE TABLE IF NOT EXISTS "website_daily_counts" (
  "day" DATE NOT NULL,
  "page" TEXT NOT NULL,
  "event" TEXT NOT NULL,
  "total" BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY ("day", "page", "event")
);
