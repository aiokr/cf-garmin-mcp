-- Weather credentials are encrypted with the instance provider encryption key.
CREATE TABLE weather_settings (
  user_id TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  api_host TEXT NOT NULL,
  encrypted_key TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  updated_at TEXT NOT NULL
);
CREATE TABLE activity_weather (
  activity_id TEXT PRIMARY KEY REFERENCES activities(id) ON DELETE CASCADE,
  latitude REAL, longitude REAL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','ready','no_location','out_of_range','error')),
  source TEXT NOT NULL DEFAULT 'qweather',
  activity_start_utc TEXT,
  location_id TEXT, location_name TEXT, timezone TEXT,
  observed_at TEXT, temperature_c REAL, humidity_pct REAL,
  wind_direction TEXT, wind_degrees REAL, wind_scale TEXT, wind_speed_kmh REAL,
  weather_text TEXT, weather_code TEXT,
  fx_link TEXT, attribution TEXT,
  fetched_at TEXT, attempted_at TEXT, error_code TEXT
);
CREATE TABLE weather_cache (
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  cache_key TEXT NOT NULL, payload TEXT NOT NULL, expires_at TEXT NOT NULL,
  PRIMARY KEY(user_id,cache_key)
);
