-- Consolidated baseline: 2026-11-29. New databases execute this file.
-- Existing matching databases adopt this same baseline via pnpm db:baseline.
-- Includes the final schema of the ten earlier development migrations.
-- Better Auth 1.7.28 tables originate from its official getMigrations() API.

CREATE TABLE "user" ("id" text not null primary key, "name" text not null, "email" text not null unique, "emailVerified" integer not null, "image" text, "createdAt" date not null, "updatedAt" date not null, "role" text not null);

CREATE TABLE "session" ("id" text not null primary key, "expiresAt" date not null, "token" text not null unique, "createdAt" date not null, "updatedAt" date not null, "ipAddress" text, "userAgent" text, "userId" text not null references "user" ("id") on delete cascade);

CREATE TABLE "account" ("id" text not null primary key, "accountId" text not null, "providerId" text not null, "userId" text not null references "user" ("id") on delete cascade, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" date, "refreshTokenExpiresAt" date, "scope" text, "password" text, "createdAt" date not null, "updatedAt" date not null);

CREATE TABLE "verification" ("id" text not null primary key, "identifier" text not null, "value" text not null, "expiresAt" date not null, "createdAt" date not null, "updatedAt" date not null);

CREATE TABLE "rateLimit" ("id" text not null primary key, "key" text not null unique, "count" integer not null, "lastRequest" bigint not null);

CREATE TABLE instance_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  owner_user_id TEXT UNIQUE REFERENCES "user"(id) ON DELETE RESTRICT,
  initialized_at INTEGER
);
INSERT INTO instance_state (id) VALUES (1);

CREATE TABLE provider_connections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  provider TEXT NOT NULL DEFAULT 'garmin' CHECK (provider = 'garmin'),
  region TEXT NOT NULL CHECK (region IN ('CN', 'GLOBAL')),
  auth_type TEXT NOT NULL CHECK (auth_type IN ('personal_api', 'credentials')),
  credential_source TEXT NOT NULL DEFAULT 'env' CHECK (credential_source = 'env'),
  external_user_id TEXT NOT NULL,
  display_name TEXT,
  encrypted_tokens TEXT,
  key_version INTEGER,
  status TEXT NOT NULL CHECK (status IN ('pending', 'connected', 'needs_reauth', 'revoked', 'error')),
  last_verified_at TEXT,
  last_synced_at TEXT,
  credential_fingerprint TEXT,
  last_error_code TEXT
);

CREATE TABLE daily_health (
  connection_id TEXT NOT NULL REFERENCES provider_connections(id), local_date TEXT NOT NULL,
  steps INTEGER, resting_hr REAL, sleep_seconds REAL, sleep_score REAL, hrv REAL,
  stress REAL, body_battery REAL, distance_m REAL,
  source TEXT NOT NULL DEFAULT 'garmin', fetched_at TEXT NOT NULL,
  availability TEXT NOT NULL,
  stress_min REAL, stress_max REAL,
  body_battery_min REAL, body_battery_max REAL,
  hrv_weekly_avg REAL, hrv_baseline_low REAL, hrv_baseline_high REAL,
  PRIMARY KEY(connection_id, local_date)
);

CREATE TABLE training_metrics (
  connection_id TEXT NOT NULL REFERENCES provider_connections(id), local_date TEXT NOT NULL,
  vo2max REAL, readiness REAL, training_load REAL, training_status TEXT,
  source TEXT NOT NULL DEFAULT 'garmin', fetched_at TEXT NOT NULL,
  availability TEXT NOT NULL,
  training_load_optimal_low REAL, training_load_optimal_high REAL,
  PRIMARY KEY(connection_id, local_date)
);

CREATE TABLE devices (
  connection_id TEXT NOT NULL REFERENCES provider_connections(id), external_device_id TEXT NOT NULL,
  model TEXT, last_seen_at TEXT NOT NULL, PRIMARY KEY(connection_id, external_device_id)
);

CREATE TABLE personal_records (
  connection_id TEXT NOT NULL REFERENCES provider_connections(id), external_id TEXT NOT NULL,
  type TEXT NOT NULL, value REAL, unit TEXT, recorded_at TEXT,
  fetched_at TEXT NOT NULL, PRIMARY KEY(connection_id, external_id)
);

CREATE TABLE sync_runs (
  id TEXT PRIMARY KEY, connection_id TEXT NOT NULL REFERENCES provider_connections(id),
  stream TEXT NOT NULL, mode TEXT NOT NULL CHECK(mode IN ('incremental','backfill')),
  start_date TEXT NOT NULL, end_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('queued','running','succeeded','partial','failed','cancelled')),
  started_at TEXT NOT NULL, finished_at TEXT, updated_at TEXT NOT NULL,
  counts INTEGER NOT NULL DEFAULT 0, error_code TEXT, workflow_id TEXT,
  initial_sync INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE sync_cursors (
  connection_id TEXT NOT NULL REFERENCES provider_connections(id), stream TEXT NOT NULL,
  checkpoint TEXT NOT NULL, last_success_at TEXT NOT NULL, PRIMARY KEY(connection_id,stream)
);

CREATE TABLE owner_settings (
  user_id TEXT PRIMARY KEY REFERENCES "user"(id),
  health_history_days INTEGER NOT NULL DEFAULT 90 CHECK(health_history_days BETWEEN 1 AND 3650),
  activity_history_days INTEGER NOT NULL DEFAULT 365 CHECK(activity_history_days BETWEEN 1 AND 7300),
  auto_sync INTEGER NOT NULL DEFAULT 1 CHECK(auto_sync IN (0,1)),
  archive_fit INTEGER NOT NULL DEFAULT 1 CHECK(archive_fit IN (0,1))
);

CREATE TABLE client_access_log (
  user_id TEXT NOT NULL REFERENCES "user"(id), client_id TEXT NOT NULL,
  last_accessed_at TEXT NOT NULL, PRIMARY KEY(user_id,client_id)
);

CREATE TABLE client_grants (
  user_id TEXT NOT NULL REFERENCES "user"(id), client_id TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1, revoked_at TEXT,
  PRIMARY KEY(user_id,client_id)
);

CREATE TABLE "oauthClient" ("id" text not null primary key, "clientId" text not null unique, "clientSecret" text, "clientDiscoveryId" text, "disabled" integer, "skipConsent" integer, "enableEndSession" integer, "subjectType" text, "scopes" text, "clientCredentialsScopes" text, "userId" text references "user" ("id") on delete cascade, "createdAt" date, "updatedAt" date, "name" text, "uri" text, "icon" text, "contacts" text, "tos" text, "policy" text, "softwareId" text, "softwareVersion" text, "softwareStatement" text, "redirectUris" text not null, "postLogoutRedirectUris" text, "backchannelLogoutUri" text, "backchannelLogoutSessionRequired" integer, "tokenEndpointAuthMethod" text, "applicationType" text, "jwks" text, "jwksUri" text, "grantTypes" text, "responseTypes" text, "requirePKCE" integer, "dpopBoundAccessTokens" integer, "referenceId" text, "metadata" text);

CREATE TABLE "oauthResource" ("id" text not null primary key, "identifier" text not null unique, "name" text not null, "accessTokenTtl" integer, "refreshTokenTtl" integer, "signingAlgorithm" text, "signingKeyId" text, "allowedScopes" text, "customClaims" text, "dpopBoundAccessTokensRequired" integer, "disabled" integer, "createdAt" date, "updatedAt" date, "policyVersion" integer, "metadata" text);

CREATE TABLE "oauthClientResource" ("id" text not null primary key, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "resourceId" text not null references "oauthResource" ("identifier") on delete cascade, "metadata" text, "createdAt" date);

CREATE TABLE "oauthRefreshToken" ("id" text not null primary key, "token" text not null unique, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "sessionId" text references "session" ("id") on delete set null, "userId" text not null references "user" ("id") on delete cascade, "referenceId" text, "authorizationCodeId" text, "resources" text, "requestedUserInfoClaims" text, "expiresAt" date not null, "createdAt" date not null, "revoked" date, "rotatedAt" date, "rotationReplayResponse" text, "rotationReplayExpiresAt" date, "authTime" date, "confirmation" text, "scopes" text not null);

CREATE TABLE "oauthAccessToken" ("id" text not null primary key, "token" text not null unique, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "sessionId" text references "session" ("id") on delete set null, "userId" text references "user" ("id") on delete cascade, "referenceId" text, "authorizationCodeId" text, "resources" text, "requestedUserInfoClaims" text, "refreshId" text references "oauthRefreshToken" ("id") on delete cascade, "expiresAt" date not null, "createdAt" date not null, "revoked" date, "confirmation" text, "scopes" text not null);

CREATE TABLE "oauthConsent" ("id" text not null primary key, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "userId" text references "user" ("id") on delete cascade, "referenceId" text, "resources" text, "requestedUserInfoClaims" text, "scopes" text not null, "createdAt" date not null, "updatedAt" date not null);

CREATE TABLE "oauthClientAssertion" ("id" text not null primary key, "expiresAt" date not null);

CREATE TABLE maintenance_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE mcp_personal_access_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  hint TEXT NOT NULL,
  scopes TEXT NOT NULL,
  resource TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);

CREATE TABLE "activities" (
  id TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES provider_connections(id),
  external_activity_id TEXT NOT NULL CHECK (id = external_activity_id),
  sport_type TEXT NOT NULL,
  name TEXT NOT NULL,
  start_time_utc TEXT NOT NULL,
  local_date TEXT NOT NULL,
  duration_s REAL, moving_s REAL, distance_m REAL,
  avg_hr REAL, max_hr REAL, avg_speed_mps REAL, avg_cadence REAL,
  avg_power_w REAL, elevation_gain_m REAL, calories_kcal REAL,
  source TEXT NOT NULL DEFAULT 'garmin',
  synced_at TEXT NOT NULL,
  source_hash TEXT NOT NULL
);

CREATE TABLE "activity_files" (
  id TEXT PRIMARY KEY,
  activity_id TEXT NOT NULL REFERENCES "activities"(id),
  format TEXT NOT NULL DEFAULT 'fit',
  r2_key TEXT, sha256 TEXT, size_bytes INTEGER,
  source TEXT NOT NULL DEFAULT 'garmin',
  status TEXT NOT NULL CHECK (status IN ('pending','ready','error')),
  error_code TEXT,
  UNIQUE(activity_id, format)
);

-- Indexes and instance invariants.
CREATE INDEX "session_userId_idx" on "session" ("userId");

CREATE INDEX "account_userId_idx" on "account" ("userId");

CREATE INDEX "verification_identifier_idx" on "verification" ("identifier");

CREATE TRIGGER enforce_single_owner BEFORE INSERT ON "user"
WHEN EXISTS (SELECT 1 FROM "user")
  OR EXISTS (SELECT 1 FROM instance_state WHERE owner_user_id IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'single_owner_instance');
END;

CREATE TRIGGER preserve_bootstrap_completion BEFORE UPDATE ON instance_state
WHEN OLD.owner_user_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'bootstrap_permanently_closed');
END;

CREATE TRIGGER preserve_instance_state BEFORE DELETE ON instance_state
BEGIN
  SELECT RAISE(ABORT, 'instance_state_required');
END;

CREATE INDEX provider_connections_owner ON provider_connections(user_id, status);

CREATE UNIQUE INDEX sync_one_active_stream ON sync_runs(connection_id,stream) WHERE status IN ('queued','running');

CREATE INDEX "oauthClient_userId_idx" on "oauthClient" ("userId");

CREATE INDEX "oauthClientResource_clientId_idx" on "oauthClientResource" ("clientId");

CREATE INDEX "oauthClientResource_resourceId_idx" on "oauthClientResource" ("resourceId");

CREATE INDEX "oauthRefreshToken_clientId_idx" on "oauthRefreshToken" ("clientId");

CREATE INDEX "oauthRefreshToken_sessionId_idx" on "oauthRefreshToken" ("sessionId");

CREATE INDEX "oauthRefreshToken_userId_idx" on "oauthRefreshToken" ("userId");

CREATE INDEX "oauthRefreshToken_authorizationCodeId_idx" on "oauthRefreshToken" ("authorizationCodeId");

CREATE INDEX "oauthAccessToken_clientId_idx" on "oauthAccessToken" ("clientId");

CREATE INDEX "oauthAccessToken_sessionId_idx" on "oauthAccessToken" ("sessionId");

CREATE INDEX "oauthAccessToken_userId_idx" on "oauthAccessToken" ("userId");

CREATE INDEX "oauthAccessToken_authorizationCodeId_idx" on "oauthAccessToken" ("authorizationCodeId");

CREATE INDEX "oauthAccessToken_refreshId_idx" on "oauthAccessToken" ("refreshId");

CREATE INDEX "oauthConsent_clientId_idx" on "oauthConsent" ("clientId");

CREATE INDEX "oauthConsent_userId_idx" on "oauthConsent" ("userId");

CREATE UNIQUE INDEX "oauthClientResource_clientId_resourceId_uidx" on "oauthClientResource" ("clientId", "resourceId");

CREATE UNIQUE INDEX provider_one_active_connection ON provider_connections(user_id,provider) WHERE status IN ('pending','connected');

CREATE INDEX mcp_pat_owner ON mcp_personal_access_tokens(user_id, created_at);

CREATE INDEX activities_time ON activities(start_time_utc DESC, id DESC);

CREATE INDEX activities_date ON activities(local_date);

CREATE INDEX activities_connection_time ON activities(connection_id, start_time_utc DESC, id);

CREATE INDEX activities_connection_date ON activities(connection_id, local_date);
