-- Public presentation preferences are separate from synchronization settings.
CREATE TABLE public_settings (
  user_id TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  publish_pace INTEGER NOT NULL DEFAULT 1 CHECK(publish_pace IN (0,1)),
  publish_heart_rate INTEGER NOT NULL DEFAULT 0 CHECK(publish_heart_rate IN (0,1)),
  publish_tracks INTEGER NOT NULL DEFAULT 0 CHECK(publish_tracks IN (0,1)),
  privacy_zones_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(privacy_zones_json))
);
