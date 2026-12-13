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
export type SecondaryStatus = {
  region: "CN" | "GLOBAL" | null;
  maskedEmail: string | null;
  secretConfigured: boolean;
  uploads: { activities: boolean; health: boolean };
};
export type ProviderStatus = {
  mode: "personal_api" | "credentials" | null;
  region: "CN" | "GLOBAL" | null;
  configured: boolean;
  status: "not_connected" | "configuration_error";
  code: string | null;
};
export type HeatmapSportCategory =
  "running" | "swimming" | "cycling" | "hiking" | "strength" | "other";
export type ActivityHeatmapDay = {
  date: string;
  count: number;
  raceCount: number;
  distanceM: number | null;
  durationSeconds: number | null;
  sportCategory?: HeatmapSportCategory;
  sportCategories?: HeatmapSportCategory[];
};
export type ActivityHeatmap = {
  year: number | null;
  years: number[];
  today: string;
  start: string;
  end: string;
  days: ActivityHeatmapDay[];
  sportDays?: (ActivityHeatmapDay & {
    sport: string;
    sportGroup: Exclude<SportGroup, "all">;
  })[];
  summary?: {
    runningCount: number;
    runningDistanceM: number | null;
    averagePaceSecondsPerKm?: number | null;
  };
  runningRecords?: {
    longestDistanceM: number | null;
    fastestTimes?: Record<
      "1k" | "5k" | "10k" | "half" | "marathon",
      number | null
    >;
  };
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
export const privacyZoneSchema = z
  .object({
    id: z.uuid(),
    name: z.string().trim().min(1).max(80),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    radiusM: z.number().min(50).max(5000),
  })
  .strict();
export const publicSettingsSchema = z
  .object({
    publicTitle: z.string().trim().min(1).max(60).default("Activity Log"),
    publishPace: z.boolean(),
    publishHeartRate: z.boolean(),
    publishTracks: z.boolean(),
    privacyZones: z
      .array(privacyZoneSchema)
      .max(20)
      .refine(
        (zones) => new Set(zones.map((zone) => zone.id)).size === zones.length,
      ),
  })
  .strict();
export type PrivacyZone = z.infer<typeof privacyZoneSchema>;
export type PublicSettings = z.infer<typeof publicSettingsSchema>;
export type RunningTotals = {
  count: number;
  durationSeconds: number | null;
  distanceM: number | null;
};
export const SPORT_GROUPS = [
  "all",
  "running",
  "swimming",
  "hiking",
  "cycling",
  "strength",
  "other",
] as const;
export type SportGroup = (typeof SPORT_GROUPS)[number];
export type PublicOverview = {
  today: string;
  totals: RunningTotals;
  month: RunningTotals;
  changes: {
    count: number | null;
    durationSeconds: number | null;
    distanceM: number | null;
  };
  weeks: {
    start: string;
    active: boolean;
    streak: number;
    days: { date: string; sports: string[] }[];
  }[];
};
export type PublicVisibility = Pick<
  PublicSettings,
  "publishPace" | "publishHeartRate"
>;
/** Anonymous homepage data; optional performance fields follow owner preferences. */
export type PublicActivity = Pick<
  ActivitySummary,
  | "id"
  | "name"
  | "sport_type"
  | "eventType"
  | "local_date"
  | "duration_s"
  | "distance_m"
> &
  Partial<Pick<ActivitySummary, "avg_speed_mps" | "avg_hr">> & {
    thumbnailUrl?: string;
    thumbnailRevision?: string;
  };
export type ApiResponse<T> = { data: T; requestId: string };
export type ApiErrorBody = {
  error: { code: string; message: string };
  requestId: string;
};

export * from "./track";

export type CalendarWeather = Pick<
  ActivityWeather,
  | "temperature_c"
  | "weather_text"
  | "weather_code"
  | "wind_degrees"
  | "wind_direction"
  | "wind_speed_kmh"
  | "wind_scale"
>;

export type DailyForecast = CalendarWeather & {
  date: string;
  city: string;
  temperature_c: number;
  high_c: number;
  night_speed_kmh: number | null;
};

export interface ActivityWeather {
  status: "pending" | "ready" | "no_location" | "out_of_range" | "error";
  source: string;
  observed_at: string | null;
  temperature_c: number | null;
  humidity_pct: number | null;
  wind_direction: string | null;
  wind_degrees: number | null;
  wind_scale: string | null;
  wind_speed_kmh: number | null;
  weather_text: string | null;
  weather_code: string | null;
  fx_link: string | null;
  attribution: string | null;
  fetched_at: string | null;
  error_code: string | null;
}
