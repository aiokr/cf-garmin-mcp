import { z } from "zod";

export const MCP_SCOPES = [
  "profile:read",
  "activities:read",
  "health:read",
  "sleep:read",
  "training:read",
  "location:read",
  "files:read",
] as const;
export const createPatSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    scopes: z
      .array(z.enum(MCP_SCOPES))
      .min(1)
      .max(MCP_SCOPES.length)
      .refine((scopes) => new Set(scopes).size === scopes.length),
    expiresInDays: z.union([z.literal(30), z.literal(90), z.literal(365)]),
  })
  .strict();
export type PersonalAccessToken = {
  id: string;
  name: string;
  hint: string;
  scopes: string[];
  createdAt: number;
  expiresAt: number;
  lastUsedAt: number | null;
  revokedAt: number | null;
};

export const bootstrapSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    email: z
      .email()
      .max(254)
      .transform((value) => value.toLowerCase()),
    password: z.string().min(8).max(128),
  })
  .strict();

export type BootstrapInput = z.infer<typeof bootstrapSchema>;
export type InstanceStatus = {
  initialized: boolean;
  bootstrapAvailable: boolean;
  stage: "development";
};
export type Owner = { id: string; name: string; email: string; role: string };
export type ProviderStatus = {
  mode: "personal_api" | "credentials" | null;
  region: "CN" | "GLOBAL" | null;
  configured: boolean;
  status: "not_connected" | "configuration_error";
  code: string | null;
};
export type ActivityHeatmapDay = {
  date: string;
  count: number;
  raceCount: number;
  distanceM: number | null;
  durationSeconds: number | null;
};
export type ActivityHeatmap = {
  year: number | null;
  years: number[];
  today: string;
  start: string;
  end: string;
  days: ActivityHeatmapDay[];
};
export function activityHeatmapRange(year: number | null, today: string) {
  if (year !== null) return { start: `${year}-01-01`, end: `${year}-12-31` };
  const date = new Date(`${today}T00:00:00Z`);
  const previousYear = date.getUTCFullYear() - 1;
  const month = date.getUTCMonth();
  const lastDay = new Date(Date.UTC(previousYear, month + 1, 0)).getUTCDate();
  // Include today, exclude the same date last year; clamp February 29 first.
  const start = new Date(
    Date.UTC(previousYear, month, Math.min(date.getUTCDate(), lastDay) + 1),
  );
  return { start: start.toISOString().slice(0, 10), end: today };
}
export type Dashboard = {
  date: string;
  timezone: string;
  source: "garmin";
  connectionId: string | null;
  freshness: {
    lastSuccessfulSync: string | null;
    status: "not_synced" | "fresh" | "stale";
  };
  metrics: {
    steps: number | null;
    distanceM: number | null;
    sleepSeconds: number | null;
    restingHr: number | null;
  };
  activities: ActivitySummary[];
  trends: Record<string, unknown>[];
  training: Record<string, unknown> | null;
  latestVo2max: { value: number; date: string } | null;
  latestReadiness: { value: number; date: string } | null;
  latestTrainingLoad: { value: number; date: string } | null;
};
export type ActivitySummary = {
  /** Original Garmin activityId, stable across connection changes. */
  id: string;
  /** Last sync source; does not partition activity identity or queries. */
  connection_id: string;
  /** Compatibility alias of id. */
  external_activity_id: string;
  sport_type: string;
  /** Garmin event purpose key (e.g. race or training); null means unavailable. */
  eventType: string | null;
  name: string;
  start_time_utc: string;
  local_date: string;
  duration_s: number | null;
  moving_s: number | null;
  distance_m: number | null;
  avg_hr: number | null;
  max_hr: number | null;
  avg_speed_mps: number | null;
  avg_cadence: number | null;
  avg_power_w: number | null;
  elevation_gain_m: number | null;
  calories_kcal: number | null;
  synced_at: string;
  source: string;
};
export type ApiResponse<T> = { data: T; requestId: string };
export type ApiErrorBody = {
  error: { code: string; message: string };
  requestId: string;
};

export * from "./track";
