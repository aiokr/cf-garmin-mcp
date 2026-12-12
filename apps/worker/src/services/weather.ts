import {
  decodeTrack,
  type DailyForecast,
} from "../../../../packages/shared/src";
import { z } from "zod";
import type { Env } from "../env";
import { seal, open } from "../lib/crypto";
import { ServiceError, safeCode } from "../lib/errors";
import { object, text, number } from "../providers/garmin/mapper";

export const weatherSettingsSchema = z.object({
  api_host: z.string().trim().min(1),
  api_key: z.string().optional(),
  enabled: z.boolean(),
});
type Settings = { api_host: string; encrypted_key: string; enabled: number };
const context = (userId: string) => ({
  userId,
  connectionId: userId,
  region: "GLOBAL",
  purpose: "qweather-api-key",
});
export async function weatherSettings(env: Env, userId: string) {
  const row = await env.DB.prepare(
    "SELECT api_host,enabled FROM weather_settings WHERE user_id=?",
  )
    .bind(userId)
    .first<{ api_host: string; enabled: number }>();
  return {
    api_host: row?.api_host || "",
    enabled: Boolean(row?.enabled),
    configured: Boolean(row),
  };
}
export async function saveWeatherSettings(
  env: Env,
  userId: string,
  input: z.infer<typeof weatherSettingsSchema>,
) {
  const old = await env.DB.prepare(
    "SELECT * FROM weather_settings WHERE user_id=?",
  )
    .bind(userId)
    .first<Settings>();
  if (!input.api_key && (!old || old.api_host !== input.api_host))
    throw new ServiceError("WEATHER_KEY_REQUIRED");
  const key = input.api_key
    ? await seal(env, context(userId), input.api_key)
    : await seal(
        env,
        context(userId),
        await open<string>(env, context(userId), old!.encrypted_key),
      );
  await env.DB.prepare(
    "INSERT INTO weather_settings (user_id,api_host,encrypted_key,enabled,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET api_host=excluded.api_host,encrypted_key=excluded.encrypted_key,enabled=excluded.enabled,updated_at=excluded.updated_at",
  )
    .bind(
      userId,
      input.api_host,
      key,
      Number(input.enabled),
      new Date().toISOString(),
    )
    .run();
  await env.DB.prepare("DELETE FROM weather_cache WHERE user_id=?")
    .bind(userId)
    .run();
}
// Kept outside Garmin's source hash so weather enrichment never invalidates FIT archives.
export async function saveWeatherLocation(
  env: Env,
  id: string,
  start: string,
  raw: unknown,
) {
  const value = object(raw),
    summary = object(value.summaryDTO);
  const lat = number(value.startLatitude ?? summary.startLatitude),
    lon = number(value.startLongitude ?? summary.startLongitude);
  const valid =
    lat !== null &&
    lon !== null &&
    Math.abs(lat) <= 90 &&
    Math.abs(lon) <= 180 &&
    !(lat === 0 && lon === 0);
  await env.DB.prepare(
    `INSERT INTO activity_weather (activity_id,activity_start_utc,latitude,longitude) VALUES (?,?,?,?) ON CONFLICT(activity_id) DO UPDATE SET
    status=CASE WHEN activity_start_utc<>excluded.activity_start_utc OR (excluded.latitude IS NOT NULL AND (latitude IS NOT excluded.latitude OR longitude IS NOT excluded.longitude)) THEN 'pending' WHEN status='no_location' AND excluded.latitude IS NOT NULL THEN 'pending' ELSE status END,
    activity_start_utc=excluded.activity_start_utc,latitude=COALESCE(excluded.latitude,latitude),longitude=COALESCE(excluded.longitude,longitude)`,
  )
    .bind(id, start, valid ? lat : null, valid ? lon : null)
    .run();
}
export async function activityWeather(env: Env, id: string) {
  return env.DB.prepare(
    "SELECT status,source,observed_at,temperature_c,humidity_pct,wind_direction,wind_degrees,wind_scale,wind_speed_kmh,weather_text,weather_code,fx_link,attribution,fetched_at,error_code FROM activity_weather WHERE activity_id=? AND (status='ready' OR EXISTS(SELECT 1 FROM activities a JOIN provider_connections c ON c.id=a.connection_id JOIN weather_settings s ON s.user_id=c.user_id WHERE a.id=activity_weather.activity_id AND s.enabled=1))",
  )
    .bind(id)
    .first();
}
async function request(
  settings: Settings,
  key: string,
  path: string,
  params: Record<string, string>,
) {
  let phase: "request" | "fetch" | "response" | "decompression" = "request";
  try {
    const upstream = new Request(
      `https://${settings.api_host}${path}?${new URLSearchParams(params)}`,
      {
        headers: { "X-QW-Api-Key": key },
        redirect: "manual",
        signal: AbortSignal.timeout(15000),
      },
    );
    phase = "fetch";
    const response = await fetch(upstream);
    if (response.status >= 300 && response.status < 400)
      throw new ServiceError("QWEATHER_REDIRECTED", 502);
    phase = "response";
    // Some runtimes leave QWeather's mandatory gzip body compressed.
    let bytes: Uint8Array<ArrayBuffer> = new Uint8Array(
      await response.arrayBuffer(),
    );
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
      phase = "decompression";
      bytes = new Uint8Array(
        await new Response(
          new Blob([bytes])
            .stream()
            .pipeThrough(new DecompressionStream("gzip")),
        ).arrayBuffer(),
      );
    }
    let data: Record<string, unknown>;
    try {
      data = object(JSON.parse(new TextDecoder().decode(bytes)));
    } catch {
      throw new ServiceError(
        response.ok
          ? "QWEATHER_INVALID_RESPONSE"
          : `QWEATHER_HTTP_${response.status}`,
        502,
      );
    }
    if (!response.ok) {
      const problem = object(data.error);
      const reasons: Record<string, string> = {
        "security-restriction": "QWEATHER_SECURITY_RESTRICTION",
        "invalid-host": "QWEATHER_INVALID_HOST",
        "authentication-failed": "QWEATHER_AUTHENTICATION_FAILED",
        forbidden: "QWEATHER_FORBIDDEN",
        "insufficient-balance": "QWEATHER_INSUFFICIENT_BALANCE",
        overdue: "QWEATHER_OVERDUE",
      };
      throw new ServiceError(
        reasons[text(problem.type).split("#").pop() || ""] ||
          `QWEATHER_HTTP_${response.status}`,
        502,
      );
    }
    if (data.code !== "200")
      throw new ServiceError(
        /^\d{3}$/.test(String(data.code))
          ? `QWEATHER_${data.code}`
          : "QWEATHER_INVALID_RESPONSE",
        502,
      );
    return data;
  } catch (e) {
    if (e instanceof ServiceError) throw e;
    if (e instanceof Error && ["TimeoutError", "AbortError"].includes(e.name))
      throw new ServiceError("QWEATHER_TIMEOUT", 502);
    const code =
      phase === "request"
        ? "QWEATHER_REQUEST_BUILD_FAILED"
        : phase === "response"
          ? "QWEATHER_RESPONSE_READ_ERROR"
          : phase === "decompression"
            ? "QWEATHER_DECOMPRESSION_ERROR"
            : "QWEATHER_NETWORK_ERROR";
    throw new ServiceError(code, 502);
  }
}
async function cached(
  env: Env,
  userId: string,
  cacheKey: string,
  fetcher: () => Promise<Record<string, unknown>>,
  ttl = 86400_000,
) {
  const now = new Date().toISOString();
  const row = await env.DB.prepare(
    "SELECT payload FROM weather_cache WHERE user_id=? AND cache_key=? AND expires_at>?",
  )
    .bind(userId, cacheKey, now)
    .first<{ payload: string }>();
  if (row) return object(JSON.parse(row.payload));
  const data = await fetcher();
  await env.DB.prepare(
    "INSERT INTO weather_cache VALUES (?,?,?,?) ON CONFLICT(user_id,cache_key) DO UPDATE SET payload=excluded.payload,expires_at=excluded.expires_at",
  )
    .bind(
      userId,
      cacheKey,
      JSON.stringify(data),
      new Date(Date.now() + ttl).toISOString(),
    )
    .run();
  return data;
}
export async function weatherCandidates(
  env: Env,
  connectionId: string,
  options: { start?: string; end?: string; force?: boolean } = {},
) {
  const settings = await env.DB.prepare(
    "SELECT w.enabled FROM weather_settings w JOIN provider_connections c ON c.user_id=w.user_id WHERE c.id=?",
  )
    .bind(connectionId)
    .first<{ enabled: number }>();
  if (!settings?.enabled) return [];
  await env.DB.prepare(
    "UPDATE activity_weather SET status='out_of_range',error_code='WEATHER_HISTORY_OUT_OF_RANGE' WHERE status IN ('pending','error') AND activity_id IN (SELECT id FROM activities WHERE connection_id=? AND start_time_utc<?)",
  )
    .bind(connectionId, new Date(Date.now() - 11 * 86400_000).toISOString())
    .run();
  await env.DB.prepare(
    "DELETE FROM weather_cache WHERE cache_key LIKE 'geo:%'",
  ).run();
  return (
    await env.DB.prepare(
      `SELECT a.id FROM activities a LEFT JOIN activity_weather w ON w.activity_id=a.id WHERE a.connection_id=? AND a.start_time_utc>=? AND a.local_date>=? AND a.local_date<=? AND (w.status IS NULL OR w.status IN ('pending','error','no_location')) AND (? OR w.attempted_at IS NULL OR w.attempted_at<?) ORDER BY a.start_time_utc LIMIT 200`,
    )
      .bind(
        connectionId,
        new Date(Date.now() - 11 * 86400_000).toISOString(),
        options.start || "0001-01-01",
        options.end || "9999-12-31",
        Number(Boolean(options.force)),
        new Date(Date.now() - 6 * 3600_000).toISOString(),
      )
      .all<{ id: string }>()
  ).results;
}
const numeric = (value: unknown, min: number, max: number) => {
  if (typeof value !== "string" || !value.trim()) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};
export async function calendarForecast(
  env: Env,
  userId: string,
): Promise<DailyForecast[]> {
  const settings = await env.DB.prepare(
    `SELECT s.api_host,s.encrypted_key,s.enabled,w.location_id,w.location_name
     FROM weather_settings s JOIN provider_connections c ON c.user_id=s.user_id
     JOIN activities a ON a.connection_id=c.id JOIN activity_weather w ON w.activity_id=a.id
     WHERE s.user_id=? AND s.enabled=1 AND w.status='ready' AND w.location_id IS NOT NULL
     ORDER BY a.start_time_utc DESC LIMIT 1`,
  )
    .bind(userId)
    .first<Settings & { location_id: string; location_name: string | null }>();
  if (!settings?.location_id) return [];
  const data = await cached(
    env,
    userId,
    `forecast:${settings.api_host}:${settings.location_id}`,
    async () =>
      request(
        settings,
        await open<string>(env, context(userId), settings.encrypted_key),
        "/v7/weather/7d",
        { location: settings.location_id, unit: "m", lang: "zh" },
      ),
    3600_000,
  );
  if (!Array.isArray(data.daily))
    throw new ServiceError("QWEATHER_INVALID_RESPONSE", 502);
  return data.daily.slice(0, 7).flatMap((value) => {
    const day = object(value);
    const low = numeric(day.tempMin, -100, 70);
    const high = numeric(day.tempMax, -100, 70);
    const date = text(day.fxDate);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      low === null ||
      high === null ||
      !text(day.textDay)
    )
      return [];
    return [
      {
        date,
        city: settings.location_name || "",
        temperature_c: low,
        high_c: high,
        weather_text: text(day.textDay),
        weather_code: text(day.iconDay),
        wind_degrees: numeric(day.wind360Day, 0, 360),
        wind_direction: text(day.windDirDay),
        wind_speed_kmh: numeric(day.windSpeedDay, 0, 1000),
        wind_scale: text(day.windScaleDay),
        night_speed_kmh: numeric(day.windSpeedNight, 0, 1000),
      },
    ];
  });
}

// Historical times are city-local (e.g. "2020-07-25 08:00"), unlike forecast ISO times.
export function matchWeatherHour(
  hours: unknown,
  start: string,
  timezone = "UTC",
): (Record<string, unknown> & { time: string }) | null {
  const target = Date.parse(start);
  if (!Array.isArray(hours) || !Number.isFinite(target)) return null;
  const localEpoch = (instant: number) => {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-CA", {
        timeZone: timezone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      })
        .formatToParts(new Date(instant))
        .map((p) => [p.type, p.value]),
    );
    return Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second),
    );
  };
  const reference = Math.floor(target / 1000) * 1000;
  const offsets = [
    ...new Set(
      [reference - 86400_000, reference, reference + 86400_000].map(
        (t) => localEpoch(t) - t,
      ),
    ),
  ];
  return (
    hours
      .map(object)
      .flatMap((hour) => {
        const time = text(hour.time);
        if (/(?:Z|[+-]\d{2}:\d{2})$/.test(time)) {
          const instant = Date.parse(time);
          return Number.isFinite(instant)
            ? [{ ...hour, time: new Date(instant).toISOString() }]
            : [];
        }
        const civil = Date.parse(time.replace(" ", "T") + "Z");
        if (!Number.isFinite(civil)) return [];
        // Preserve both candidates for a repeated local hour at the autumn DST transition.
        return offsets
          .map((offset) => civil - offset)
          .filter((instant) => localEpoch(instant) === civil)
          .map((instant) => ({
            ...hour,
            time: new Date(instant).toISOString(),
          }));
      })
      .filter((hour) => Math.abs(Date.parse(hour.time) - target) <= 3600_000)
      .sort(
        (a, b) =>
          Math.abs(Date.parse(a.time) - target) -
          Math.abs(Date.parse(b.time) - target),
      )[0] || null
  );
}
export async function weatherDiagnostics(
  env: Env,
  connectionId: string,
  start: string,
  end: string,
) {
  const cutoff = new Date(Date.now() - 11 * 86400_000).toISOString();
  const rows = await env.DB.prepare(
    `WITH coverage AS (
      SELECT CASE WHEN a.start_time_utc<? AND COALESCE(w.status,'pending')<>'ready' THEN 'out_of_range' ELSE COALESCE(w.status,'pending') END status,
      CASE WHEN a.start_time_utc<? AND COALESCE(w.status,'pending')<>'ready' THEN 'WEATHER_HISTORY_OUT_OF_RANGE' ELSE w.error_code END error_code
      FROM activities a LEFT JOIN activity_weather w ON w.activity_id=a.id WHERE a.connection_id=? AND a.local_date BETWEEN ? AND ?
    ) SELECT status,error_code,count(*) count FROM coverage GROUP BY status,error_code`,
  )
    .bind(cutoff, cutoff, connectionId, start, end)
    .all<{ status: string; error_code: string | null; count: number }>();
  const descriptions: Record<string, string> = {
    QWEATHER_SECURITY_RESTRICTION:
      "和风天气拒绝请求：安全限制，请检查控制台的安全设置",
    QWEATHER_NETWORK_ERROR: "无法连接和风天气服务",
    QWEATHER_REQUEST_BUILD_FAILED: "天气请求构造失败，尚未发送到和风天气",
    QWEATHER_TIMEOUT: "和风天气请求超时",
    QWEATHER_RESPONSE_READ_ERROR: "和风天气响应接收失败",
    QWEATHER_DECOMPRESSION_ERROR: "和风天气响应解压失败",
    QWEATHER_REDIRECTED: "和风天气返回重定向，请核对 API Host",
    QWEATHER_INVALID_RESPONSE: "和风天气返回的数据无法解析",
    QWEATHER_HOUR_UNAVAILABLE: "历史数据中未找到训练开始时间附近的天气",
    WEATHER_WAITING_FOR_HISTORY: "当天历史天气尚未提供，等待后续同步",
    WEATHER_HISTORY_OUT_OF_RANGE: "超出最近 10 天的历史天气范围",
    WEATHER_NO_LOCATION: "活动没有可用地点",
  };
  return {
    unavailable: rows.results.some((row) =>
      ["error", "pending"].includes(row.status),
    ),
    sources: rows.results.length
      ? rows.results.map(
          (row) =>
            `${row.error_code ? descriptions[row.error_code] || row.error_code : row.status === "ready" ? "已有训练天气" : row.status === "no_location" ? "活动没有可用地点" : "尚有活动天气未获取"}（${row.count} 条）`,
        )
      : ["该日期范围没有已同步活动"],
  };
}
export async function syncActivityWeather(
  env: Env,
  userId: string,
  id: string,
) {
  const settings = await env.DB.prepare(
    "SELECT * FROM weather_settings WHERE user_id=? AND enabled=1",
  )
    .bind(userId)
    .first<Settings>();
  if (!settings) return { count: 0, unavailable: false };
  const row = await env.DB.prepare(
    "SELECT a.start_time_utc,w.latitude,w.longitude,w.status FROM activities a JOIN provider_connections c ON c.id=a.connection_id LEFT JOIN activity_weather w ON w.activity_id=a.id WHERE a.id=? AND c.user_id=?",
  )
    .bind(id, userId)
    .first<{
      start_time_utc: string;
      latitude: number | null;
      longitude: number | null;
      status: string | null;
    }>();
  if (!row || row.status === "ready") return { count: 0, unavailable: false };
  const now = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO activity_weather (activity_id,activity_start_utc) VALUES (?,?) ON CONFLICT(activity_id) DO NOTHING",
  )
    .bind(id, row.start_time_utc)
    .run();
  const state = async (status: string, code: string | null = null) => {
    await env.DB.prepare(
      "UPDATE activity_weather SET status=?,error_code=?,attempted_at=? WHERE activity_id=?",
    )
      .bind(status, code, now, id)
      .run();
    return { count: 0, unavailable: status === "error", errorCode: code };
  };
  if (row.latitude === null || row.longitude === null) {
    const track = await env.DB.prepare(
      "SELECT t.segments_json FROM activity_tracks t JOIN activity_files f ON f.activity_id=t.activity_id AND f.sha256=t.source_sha256 WHERE t.activity_id=? AND t.status='ready' AND f.status='ready'",
    )
      .bind(id)
      .first<{ segments_json: string }>();
    if (track) {
      try {
        const point = decodeTrack(JSON.parse(track.segments_json))[0]?.[0];
        if (point && Number.isFinite(point[0]) && Number.isFinite(point[1])) {
          row.longitude = point[0];
          row.latitude = point[1];
          await saveWeatherLocation(env, id, row.start_time_utc, {
            startLatitude: point[1],
            startLongitude: point[0],
          });
        }
      } catch {
        /* An unusable derived route is not a weather location. */
      }
    }
    if (row.latitude === null || row.longitude === null)
      return state("no_location", "WEATHER_NO_LOCATION");
  }
  // No historical endpoint for today. Do not substitute forecasts or current conditions.
  try {
    const key = await open<string>(
      env,
      context(userId),
      settings.encrypted_key,
    );
    const coords = `${row.longitude.toFixed(2)},${row.latitude.toFixed(2)}`;
    const geo = await request(settings, key, "/geo/v2/city/lookup", {
      location: coords,
      number: "1",
      lang: "zh",
    });
    const location = object(
      Array.isArray(geo.location) ? geo.location[0] : null,
    );
    if (!text(location.id) || !text(location.tz))
      throw new ServiceError("QWEATHER_LOCATION_UNAVAILABLE", 502);
    const formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: text(location.tz),
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const date = formatter.format(new Date(row.start_time_utc));
    const today = formatter.format(new Date());
    const age = (Date.parse(today) - Date.parse(date)) / 86400_000;
    if (age < 1) return state("pending", "WEATHER_WAITING_FOR_HISTORY");
    if (age > 10) return state("out_of_range", "WEATHER_HISTORY_OUT_OF_RANGE");
    const data = await cached(
      env,
      userId,
      `history:${settings.api_host}:${location.id}:${date}`,
      () =>
        request(settings, key, "/v7/historical/weather", {
          location: text(location.id),
          date: date.replaceAll("-", ""),
          unit: "m",
          lang: "zh",
        }),
    );
    const hour = matchWeatherHour(
      data.weatherHourly,
      row.start_time_utc,
      text(location.tz),
    );
    if (!hour) throw new ServiceError("QWEATHER_HOUR_UNAVAILABLE", 502);
    const temp = numeric(hour.temp, -100, 70),
      humidity = numeric(hour.humidity, 0, 100);
    if (
      temp === null ||
      humidity === null ||
      !text(hour.text) ||
      !text(hour.windDir) ||
      !text(hour.windScale)
    )
      throw new ServiceError("QWEATHER_INVALID_RESPONSE", 502);
    const saved = await env.DB.prepare(
      `UPDATE activity_weather SET status='ready',location_id=?,location_name=?,timezone=?,observed_at=?,temperature_c=?,humidity_pct=?,wind_direction=?,wind_degrees=?,wind_scale=?,wind_speed_kmh=?,weather_text=?,weather_code=?,fx_link=?,attribution=?,fetched_at=?,attempted_at=?,error_code=NULL WHERE activity_id=? AND activity_start_utc=? AND latitude=? AND longitude=? AND EXISTS(SELECT 1 FROM weather_settings WHERE user_id=? AND enabled=1 AND encrypted_key=?)`,
    )
      .bind(
        text(location.id),
        text(location.name),
        text(location.tz),
        text(hour.time),
        temp,
        humidity,
        text(hour.windDir),
        numeric(hour.wind360, 0, 360),
        text(hour.windScale),
        numeric(hour.windSpeed, 0, 1000),
        text(hour.text),
        text(hour.icon),
        text(data.fxLink),
        JSON.stringify(object(data.refer)),
        now,
        now,
        id,
        row.start_time_utc,
        row.latitude,
        row.longitude,
        userId,
        settings.encrypted_key,
      )
      .run();
    await env.DB.prepare("DELETE FROM weather_cache WHERE expires_at<?")
      .bind(now)
      .run();
    return { count: Number(saved.meta.changes > 0), unavailable: false };
  } catch (e) {
    return state("error", safeCode(e));
  }
}
