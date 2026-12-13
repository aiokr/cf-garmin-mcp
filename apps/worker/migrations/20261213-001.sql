CREATE TABLE secondary_upload_settings (
  user_id TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  activities INTEGER CHECK(activities IN (0,1)),
  health INTEGER CHECK(health IN (0,1))
);

ALTER TABLE sync_runs ADD COLUMN secondary_uploaded INTEGER;
ALTER TABLE sync_runs ADD COLUMN secondary_skipped INTEGER;
ALTER TABLE sync_runs ADD COLUMN secondary_failed INTEGER;
ALTER TABLE sync_runs ADD COLUMN secondary_error TEXT;
