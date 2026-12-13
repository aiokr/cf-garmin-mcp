import { activityWeather } from "./weather";
import { APP_TIMEZONE } from "../config";
import { z } from "zod";
import type { Env } from "../env";
import type { Connection } from "../durable-objects/garmin-auth";
import type { Activity } from "../providers/garmin/mapper";
import { ServiceError } from "../lib/errors";
import { parseActivityFile } from "./activity-file";
import { sha256, base64, unbase64 } from "../lib/crypto";
import { dateInZone, daysBetween } from "./sync";
import { activityHeatmapRange } from "../../../../packages/shared/src";
import type {
  ActivityHeatmap,
  ActivityHeatmapDay,
  SportGroup,
  HeatmapSportCategory,
} from "../../../../packages/shared/src";

import {
  heatmapSportCategory,
  sportGroupClause,
  sportGroupExpression,
} from "./sport-groups";

export const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (date) =>
      !Number.isNaN(Date.parse(date)) &&
      new Date(date).toISOString().slice(0, 10) === date,
  );
export const rangeSchema = z
  .object({ start: dateSchema, end: dateSchema })
  .refine(
    (range) =>
      range.start <= range.end &&
      Date.parse(range.end) - Date.parse(range.start) <= 365 * 86_400_000,
  );
export async function ownerConnection(
  env: Env,
  userId: string,
  id?: string,
): Promise<Connection | null> {
  const query =
    "SELECT * FROM provider_connections WHERE user_id=?" +
    (id
      ? " AND id=?"
      : " AND external_user_id NOT LIKE 'pending:%' ORDER BY (status='connected') DESC,last_verified_at DESC") +
    " LIMIT 1";
  const row = await env.DB.prepare(query)
    .bind(...(id ? [userId, id] : [userId]))
    .first<Connection>();
  if (id && !row) throw new ServiceError("CONNECTION_NOT_FOUND", 404);
  return row;
}
export async function activityTypes(env: Env, userId: string) {
  const rows = await env.DB.prepare(
    "SELECT DISTINCT a.sport_type FROM activities a JOIN provider_connections c ON c.id=a.connection_id WHERE c.user_id=? ORDER BY a.sport_type",
  )
    .bind(userId)
    .all<{ sport_type: string }>();
  return rows.results.map((row) => row.sport_type);
}
export async function activityHeatmap(
  env: Env,
  userId: string,
  year: number | null = null,
  today = dateInZone(APP_TIMEZONE),
  sport: string | null = null,
  sportGroup: SportGroup | null = null,
): Promise<ActivityHeatmap> {
  const range = activityHeatmapRange(year, today);
  const queryEnd = range.end < today ? range.end : today;
  const [days, years, sportDays] = await Promise.all([
    env.DB.prepare(
      `WITH daily_sports AS (
       SELECT a.local_date AS date, ${heatmapSportCategory} AS sportCategory, COUNT(*) AS count,
        SUM(a.distance_m) AS distanceM, SUM(a.duration_s) AS durationSeconds,
        SUM(CASE WHEN lower(a.eventType)='race' THEN 1 ELSE 0 END) AS raceCount
       FROM activities a JOIN provider_connections c ON c.id=a.connection_id
       WHERE c.user_id=? AND a.local_date BETWEEN ? AND ?
         AND (? IS NULL OR a.sport_type=?) AND ${sportGroupClause(sportGroup)}
       GROUP BY a.local_date, ${heatmapSportCategory}
       ), ranked AS (
         SELECT *, ROW_NUMBER() OVER (
           PARTITION BY date ORDER BY COALESCE(durationSeconds,0) DESC, count DESC, sportCategory
         ) AS sportRank FROM daily_sports
       )
       SELECT date, SUM(count) AS count, SUM(distanceM) AS distanceM,
         SUM(durationSeconds) AS durationSeconds, SUM(raceCount) AS raceCount,
         MAX(CASE WHEN sportRank=1 THEN sportCategory END) AS sportCategory,
         json_group_array(sportCategory) AS sportCategoriesJson
       FROM ranked GROUP BY date ORDER BY date`,
    )
      .bind(userId, range.start, queryEnd, sport, sport)
      .all<ActivityHeatmapDay & { sportCategoriesJson: string }>(),
    env.DB.prepare(
      `SELECT DISTINCT CAST(substr(a.local_date,1,4) AS INTEGER) AS year
       FROM activities a JOIN provider_connections c ON c.id=a.connection_id
       WHERE c.user_id=? AND a.local_date>= '1970-01-01' AND a.local_date<=?
         AND (? IS NULL OR a.sport_type=?) AND ${sportGroupClause(sportGroup)}`,
    )
      .bind(userId, today, sport, sport)
      .all<{ year: number }>(),
    env.DB.prepare(
      `SELECT a.local_date AS date, a.sport_type AS sport,
        ${sportGroupExpression} AS sportGroup, ${heatmapSportCategory} AS sportCategory,
        COUNT(*) AS count, SUM(a.distance_m) AS distanceM,
        SUM(a.duration_s) AS durationSeconds,
        SUM(CASE WHEN lower(a.eventType)='race' THEN 1 ELSE 0 END) AS raceCount
       FROM activities a JOIN provider_connections c ON c.id=a.connection_id
       WHERE c.user_id=? AND a.local_date BETWEEN ? AND ?
         AND (? IS NULL OR a.sport_type=?) AND ${sportGroupClause(sportGroup)}
       GROUP BY a.local_date, a.sport_type ORDER BY a.local_date, a.sport_type`,
    )
      .bind(userId, range.start, queryEnd, sport, sport)
      .all<NonNullable<ActivityHeatmap["sportDays"]>[number]>(),
  ]);
  return {
    year,
    today,
    ...range,
    years: [
      ...new Set([
        Number(today.slice(0, 4)),
        ...(year === null ? [] : [year]),
        ...years.results.map((row) => row.year),
      ]),
    ].sort((a, b) => b - a),
    days: days.results.map(({ sportCategoriesJson, ...day }) => ({
      ...day,
      sportCategories: JSON.parse(
        sportCategoriesJson,
      ) as HeatmapSportCategory[],
    })),
    sportDays: sportDays.results,
  };
}
export async function activityPage(
  env: Env,
  userId: string,
  options: {
    weather?: "1";
    start?: string;
    end?: string;
    sport?: string;
    search?: string;
    limit?: number;
    cursor?: string;
    minDistanceKm?: number;
    maxDistanceKm?: number;
    minDurationMinutes?: number;
    maxDurationMinutes?: number;
    maxAveragePace?: number;
  },
) {
  const connection = await ownerConnection(env, userId);
  const limit = Math.min(options.limit || 20, 100);
  const clauses = ["c.user_id=?"];
  const values: (string | number)[] = [userId];
  for (const [key, operator, value] of [
    ["a.local_date", ">=", options.start],
    ["a.local_date", "<=", options.end],
    ["a.sport_type", "=", options.sport],
  ] as const)
    if (value !== undefined) {
      clauses.push(`${key}${operator}?`);
      values.push(value);
    }
  for (const [expression, operator, value] of [
    ["a.distance_m / 1000.0", ">=", options.minDistanceKm],
    ["a.distance_m / 1000.0", "<=", options.maxDistanceKm],
    ["a.duration_s / 60.0", ">=", options.minDurationMinutes],
    ["a.duration_s / 60.0", "<=", options.maxDurationMinutes],
    ["1000.0 / a.avg_speed_mps / 60.0", "<=", options.maxAveragePace],
  ] as const)
    if (value !== undefined) {
      clauses.push(`${expression}${operator}?`);
      values.push(value);
    }
  if (options.maxAveragePace !== undefined) clauses.push("a.avg_speed_mps>0");
  if (options.search) {
    clauses.push("a.name LIKE ? ESCAPE '\\'");
    values.push(`%${options.search.replace(/[\\%_]/g, "\\$&")}%`);
  }
  const filters = [
    options.minDistanceKm,
    options.maxDistanceKm,
    options.minDurationMinutes,
    options.maxDurationMinutes,
    options.maxAveragePace,
  ];
  const context = JSON.stringify([
    userId,
    options.start || "",
    options.end || "",
    options.sport || "",
    options.search || "",
    ...(filters.some((value) => value !== undefined) ? filters : []),
  ]);
  if (options.cursor) {
    let cursor: { date: string; id: string; context: string };
    try {
      cursor = JSON.parse(
        new TextDecoder().decode(unbase64(options.cursor)),
      ) as typeof cursor;
    } catch {
      throw new ServiceError("INVALID_CURSOR");
    }
    if (
      cursor.context !== context ||
      typeof cursor.date !== "string" ||
      typeof cursor.id !== "string"
    )
      throw new ServiceError("INVALID_CURSOR");
    clauses.push("(a.start_time_utc<? OR (a.start_time_utc=? AND a.id<?))");
    values.push(cursor.date, cursor.date, cursor.id);
  }
  const weatherFields = options.weather
    ? ", w.source AS weather_source, w.temperature_c, w.weather_text, w.weather_code, w.wind_degrees, w.wind_direction, w.wind_speed_kmh, w.wind_scale"
    : "";
  const weatherJoin = options.weather
    ? "LEFT JOIN activity_weather w ON w.activity_id=a.id AND w.status='ready' AND w.source<>'qweather_now'"
    : "";
  const results = (
    await env.DB.prepare(
      `SELECT a.*${weatherFields} FROM activities a JOIN provider_connections c ON c.id=a.connection_id
       ${weatherJoin} WHERE ${clauses.join(" AND ")} ORDER BY a.start_time_utc DESC,a.id DESC LIMIT ?`,
    )
      .bind(...values, limit + 1)
      .all<Activity>()
  ).results;
  const hasMore = results.length > limit;
  const items = results.slice(0, limit);
  const last = items.at(-1);
  return {
    items,
    nextCursor:
      hasMore && last
        ? base64(
            new TextEncoder().encode(
              JSON.stringify({
                date: last.start_time_utc,
                id: last.id,
                context,
              }),
            ),
          )
        : null,
    connectionId: connection?.id || null,
  };
}
export async function getActivity(env: Env, userId: string, id: string) {
  const row = await env.DB.prepare(
    "SELECT a.* FROM activities a JOIN provider_connections c ON c.id=a.connection_id WHERE a.id=? AND c.user_id=?",
  )
    .bind(id, userId)
    .first<Activity>();
  if (!row) throw new ServiceError("ACTIVITY_NOT_FOUND", 404);
  return { ...row, weather: await activityWeather(env, id) };
}
export async function getActivityFile(
  env: Env,
  userId: string,
  id: string,
  fileId?: string,
) {
  await getActivity(env, userId, id);
  const file = await env.DB.prepare(
    "SELECT f.* FROM activity_files f JOIN activities a ON a.id=f.activity_id JOIN provider_connections c ON c.id=a.connection_id WHERE f.activity_id=? AND c.user_id=? AND f.status='ready'" +
      (fileId ? " AND f.id=?" : "") +
      " LIMIT 1",
  )
    .bind(...(fileId ? [id, userId, fileId] : [id, userId]))
    .first<{
      id: string;
      r2_key: string;
      sha256: string;
      size_bytes: number;
      format: "fit" | "gpx";
    }>();
  if (!file) throw new ServiceError("ACTIVITY_FILE_UNAVAILABLE", 404);
  const object = await env.FIT_BUCKET.get(file.r2_key);
  if (
    !object ||
    object.size !== file.size_bytes ||
    (object.customMetadata?.sha256 !== undefined &&
      object.customMetadata.sha256 !== file.sha256)
  )
    throw new ServiceError("ACTIVITY_FILE_UNAVAILABLE", 404);
  if (
    object.size > Math.min(Number(env.MAX_FIT_BYTES) || 16_777_216, 33_554_432)
  )
    throw new ServiceError("FIT_TOO_LARGE", 413);
  const bytes = new Uint8Array(await object.arrayBuffer());
  if ((await sha256(bytes)) !== file.sha256)
    throw new ServiceError("FIT_INTEGRITY_FAILED", 502);
  return { file, bytes };
}
export async function activityDetails(
  env: Env,
  userId: string,
  id: string,
  maxPoints = 2000,
) {
  const { bytes } = await getActivityFile(env, userId, id);
  return parseActivityFile(bytes, maxPoints);
}
async function latestVo2max(
  env: Env,
  userId: string,
  connectionId: string,
  date: string,
) {
  return latestTrainingMetric(env, userId, connectionId, date, "vo2max");
}
async function latestTrainingMetric(
  env: Env,
  userId: string,
  connectionId: string,
  date: string,
  metric: "vo2max" | "readiness" | "training_load",
) {
  return env.DB.prepare(
    `SELECT t.${metric} AS value,t.local_date AS date
     FROM training_metrics t JOIN provider_connections c ON c.id=t.connection_id
     WHERE c.user_id=? AND t.connection_id=? AND t.local_date<=?
       AND typeof(t.${metric}) IN ('integer','real')
       AND t.${metric}${metric === "vo2max" ? ">0" : ">=0"}
     ORDER BY t.local_date DESC LIMIT 1`,
  )
    .bind(userId, connectionId, date)
    .first<{ value: number; date: string }>();
}
export async function dateRows(
  env: Env,
  userId: string,
  table: "daily_health" | "training_metrics",
  start: string,
  end: string,
  connectionId?: string,
) {
  if (!rangeSchema.safeParse({ start, end }).success)
    throw new ServiceError("INVALID_DATE_RANGE");
  const connection = await ownerConnection(env, userId, connectionId);
  if (!connection)
    return {
      items: [],
      connectionId: null,
      source: "garmin",
      range: { start, end },
      ...(table === "training_metrics"
        ? {
            latestVo2max: null,
            latestReadiness: null,
            latestTrainingLoad: null,
          }
        : {}),
    };
  const items = (
    await env.DB.prepare(
      `SELECT d.* FROM ${table} d JOIN provider_connections c ON c.id=d.connection_id WHERE c.user_id=? AND d.connection_id=? AND d.local_date>=? AND d.local_date<=? ORDER BY d.local_date`,
    )
      .bind(userId, connection.id, start, end)
      .all<Record<string, unknown>>()
  ).results;
  const byDate = new Map(items.map((row) => [row.local_date, row]));
  const fields =
    table === "daily_health"
      ? [
          "steps",
          "resting_hr",
          "sleep_seconds",
          "sleep_score",
          "hrv",
          "hrv_weekly_avg",
          "hrv_baseline_low",
          "hrv_baseline_high",
          "stress",
          "stress_min",
          "stress_max",
          "body_battery",
          "body_battery_min",
          "body_battery_max",
          "distance_m",
        ]
      : [
          "vo2max",
          "readiness",
          "training_load",
          "training_load_optimal_low",
          "training_load_optimal_high",
          "training_status",
        ];
  const complete = daysBetween(start, end).map(
    (date) =>
      byDate.get(date) || {
        connection_id: connection.id,
        local_date: date,
        source: "garmin",
        fetched_at: null,
        missing: true,
        ...Object.fromEntries(fields.map((field) => [field, null])),
      },
  );
  const [vo2max, readiness, trainingLoad] =
    table === "training_metrics"
      ? await Promise.all([
          latestVo2max(env, userId, connection.id, end),
          latestTrainingMetric(env, userId, connection.id, end, "readiness"),
          latestTrainingMetric(
            env,
            userId,
            connection.id,
            end,
            "training_load",
          ),
        ])
      : [null, null, null];
  return {
    items: complete,
    connectionId: connection.id,
    source: "garmin",
    range: { start, end },
    ...(table === "training_metrics"
      ? {
          latestVo2max: vo2max,
          latestReadiness: readiness,
          latestTrainingLoad: trainingLoad,
        }
      : {}),
  };
}
export async function dashboard(env: Env, userId: string, date: string) {
  const connection = await ownerConnection(env, userId);
  const health = connection
    ? await env.DB.prepare(
        "SELECT * FROM daily_health WHERE connection_id=? AND local_date=?",
      )
        .bind(connection.id, date)
        .first<Record<string, number | null>>()
    : null;
  const training = connection
    ? await env.DB.prepare(
        "SELECT * FROM training_metrics WHERE connection_id=? AND local_date=?",
      )
        .bind(connection.id, date)
        .first()
    : null;
  const activity = await activityPage(env, userId, { limit: 5 });
  const start = new Date(Date.parse(date) - 6 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const trends = await dateRows(env, userId, "daily_health", start, date);
  const lastSuccessfulSync = connection?.last_synced_at || null;
  const status = !lastSuccessfulSync
    ? "not_synced"
    : Date.now() - Date.parse(lastSuccessfulSync) > 6 * 3600_000
      ? "stale"
      : "fresh";
  const [vo2max, readiness, trainingLoad] = connection
    ? await Promise.all([
        latestVo2max(env, userId, connection.id, date),
        latestTrainingMetric(env, userId, connection.id, date, "readiness"),
        latestTrainingMetric(env, userId, connection.id, date, "training_load"),
      ])
    : [null, null, null];
  return {
    date,
    timezone: APP_TIMEZONE,
    source: "garmin" as const,
    connectionId: connection?.id || null,
    freshness: { lastSuccessfulSync, status },
    metrics: {
      steps: health?.steps ?? null,
      distanceM: health?.distance_m ?? null,
      sleepSeconds: health?.sleep_seconds ?? null,
      restingHr: health?.resting_hr ?? null,
    },
    activities: activity.items,
    trends: trends.items,
    training,
    latestVo2max: vo2max,
    latestReadiness: readiness,
    latestTrainingLoad: trainingLoad,
  };
}
export function defaultRange(_env: Env, days = 30) {
  const end = dateInZone(APP_TIMEZONE);
  const start = new Date(Date.parse(end) - (days - 1) * 86_400_000)
    .toISOString()
    .slice(0, 10);
  return { start, end };
}
