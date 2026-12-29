-- Metadata table (records which dataVersion D1 holds and when it was released).
-- 0001_init.sql deliberately does not drop this table, so resetting the schema and data
-- keeps it. sync-d1.ts replaces dataVersion and releasedAt in the transaction that resets and loads.
CREATE TABLE IF NOT EXISTS "_meta" (
  "key"   TEXT PRIMARY KEY NOT NULL,
  "value" TEXT NOT NULL
);
