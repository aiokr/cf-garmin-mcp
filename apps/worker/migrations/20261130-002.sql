-- Rebuildable, private GPS summaries. Original FIT files remain authoritative.
CREATE TABLE activity_tracks (
  activity_id TEXT PRIMARY KEY REFERENCES activities(id) ON DELETE CASCADE,
  source_sha256 TEXT NOT NULL CHECK(length(source_sha256)=64),
  generator_version INTEGER NOT NULL CHECK(generator_version>=1),
  encoding TEXT NOT NULL DEFAULT 'polyline5' CHECK(encoding='polyline5'),
  status TEXT NOT NULL CHECK(status IN ('pending','ready','no_gps','error')),
  segments_json TEXT, original_point_count INTEGER CHECK(original_point_count>=0),
  point_count INTEGER CHECK(point_count>=0), segment_count INTEGER CHECK(segment_count>=0),
  tolerance_m REAL CHECK(tolerance_m>=0), bbox_json TEXT, error_code TEXT,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0),
  next_retry_at TEXT, last_attempt_key TEXT, updated_at TEXT NOT NULL,
  CHECK (COALESCE(
    (status='ready' AND segments_json IS NOT NULL AND bbox_json IS NOT NULL
      AND original_point_count IS NOT NULL AND point_count>=2 AND segment_count>=1
      AND point_count<=original_point_count AND segment_count*2<=point_count
      AND point_count<=4096 AND segment_count<=256
      AND length(CAST(segments_json AS BLOB))<=65536
      AND tolerance_m IS NOT NULL AND error_code IS NULL)
    OR (status='no_gps' AND segments_json IS NULL AND bbox_json IS NULL
      AND original_point_count IS NOT NULL AND point_count=0 AND segment_count=0 AND error_code IS NULL)
    OR (status='pending' AND segments_json IS NULL AND bbox_json IS NULL AND error_code IS NULL)
    OR (status='error' AND segments_json IS NULL AND bbox_json IS NULL AND error_code IS NOT NULL), 0))
);
CREATE INDEX activity_tracks_retry ON activity_tracks(status,next_retry_at,activity_id);
CREATE UNIQUE INDEX sync_one_active_tracks ON sync_runs(stream)
  WHERE stream='tracks' AND status IN ('queued','running');
