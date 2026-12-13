import { saveWeatherLocation } from "./weather";
import { decodeTrack } from "../../../../packages/shared/src";
import { APP_TIMEZONE } from "../config";
import type { Env } from "../env";
import { pruneSyncHistory } from "./sync-history";
import { readProvider, type Connection } from "../durable-objects/garmin-auth";
import {
  mapActivity,
  mapHealth,
  mapStress,
  mapTraining,
  object,
  text,
  number,
} from "../providers/garmin/mapper";
import { sha256 } from "../lib/crypto";
import { ServiceError, safeCode } from "../lib/errors";
import { extractActivityFile, parseActivityRecords } from "./activity-file";
import {
  generateTrack,
  trackError,
  type TrackGeometry,
} from "./track-geometry";
import { trackStatement } from "./tracks";
import type { ProviderOperation } from "../providers/garmin/client";

export const dateInZone = (zone: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date());
export function daysBetween(start: string, end: string): string[] {
  const days: string[] = [];
  for (
    let time = Date.parse(start);
    time <= Date.parse(end);
    time += 86_400_000
  ) {
    if (days.length >= 366) throw new ServiceError("DATE_RANGE_TOO_LARGE");
    days.push(new Date(time).toISOString().slice(0, 10));
  }
  return days;
}
export function activityWindows(start: string, end: string) {
  const windows: { start: string; end: string }[] = [];
  for (
    let time = Date.parse(start);
    time <= Date.parse(end);
    time += 30 * 86400_000
  ) {
    windows.push({
      start: new Date(time).toISOString().slice(0, 10),
      end: new Date(Math.min(time + 29 * 86400_000, Date.parse(end)))
        .toISOString()
        .slice(0, 10),
    });
  }
  return windows;
}
export async function startSync(
  env: Env,
  connection: Connection,
  stream: string,
  start: string,
  end: string,
  mode = "incremental",
  initial = false,
) {
  if (stream === "training" && connection.auth_type === "personal_api")
    throw new ServiceError("PROVIDER_OPERATION_UNSUPPORTED", 422);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  // Partial unique index makes the stream lock authoritative across Cron/Web calls.
  try {
    await env.DB.prepare(
      "INSERT INTO sync_runs (id,connection_id,stream,mode,start_date,end_date,status,started_at,updated_at,workflow_id,initial_sync) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    )
      .bind(
        id,
        connection.id,
        stream,
        mode,
        start,
        end,
        "queued",
        now,
        now,
        id,
        Number(initial),
      )
      .run();
  } catch (error) {
    const active = await env.DB.prepare(
      stream === "tracks"
        ? "SELECT id FROM sync_runs WHERE stream=? AND status IN ('queued','running')"
        : "SELECT id FROM sync_runs WHERE connection_id=? AND stream=? AND status IN ('queued','running')",
    )
      .bind(...(stream === "tracks" ? [stream] : [connection.id, stream]))
      .first<{ id: string }>();
    if (active) return { id: active.id, existing: true };
    throw error;
  }
  try {
    await env.SYNC_WORKFLOW.create({ id, params: { runId: id } });
  } catch (error) {
    await env.DB.prepare(
      "UPDATE sync_runs SET status=?,error_code=?,finished_at=? WHERE id=?",
    )
      .bind("failed", "WORKFLOW_START_FAILED", new Date().toISOString(), id)
      .run();
    throw error;
  }
  await pruneSyncHistory(env);
  return { id, existing: false };
}

export async function syncActivityPage(
  env: Env,
  row: Connection,
  start: string,
  end: string,
  offset: number,
  archive: boolean,
) {
  const raw = await readProvider<unknown>(env, row, "activities", {
    date: start,
    endDate: end,
    start: offset,
    limit: 50,
  });
  if (!Array.isArray(raw))
    throw new ServiceError("INVALID_UPSTREAM_RESPONSE", 502);
  let count = 0;
  const activityIds: string[] = [];
  for (const value of raw) {
    const activity = mapActivity(value, APP_TIMEZONE);
    if (!activity) throw new ServiceError("INVALID_ACTIVITY_RESPONSE", 502);
    const id = activity.external_activity_id;
    activityIds.push(id);
    // Event categorization is summary metadata, not a change to the FIT file.
    // Excluding it also preserves pre-migration hashes for existing archives.
    const { eventType: _eventType, ...fileSummary } = activity;
    const hash = await sha256(JSON.stringify(fileSummary));
    const now = new Date().toISOString();
    const previous = await env.DB.prepare(
      "SELECT a.source_hash FROM activities a JOIN provider_connections c ON c.id=a.connection_id WHERE a.id=? AND c.user_id=?",
    )
      .bind(id, row.user_id)
      .first<{ source_hash: string }>();
    const fields = Object.keys(activity);
    const values = Object.values(activity);
    await env.DB.prepare(
      `INSERT INTO activities (id,connection_id,${fields.join(",")},synced_at,source_hash) VALUES (${Array(
        fields.length + 4,
      )
        .fill("?")
        .join(
          ",",
        )}) ON CONFLICT(id) DO UPDATE SET connection_id=excluded.connection_id,${fields
        .filter((field) => field !== "external_activity_id")
        .map((field) =>
          field === "eventType"
            ? "eventType=COALESCE(excluded.eventType,activities.eventType)"
            : `${field}=excluded.${field}`,
        )
        .join(
          ",",
        )},synced_at=excluded.synced_at,source_hash=excluded.source_hash`,
    )
      .bind(id, row.id, ...values, now, hash)
      .run();
    await saveWeatherLocation(env, id, activity.start_time_utc, value);
    if (archive) {
      await env.DB.prepare(
        "INSERT INTO activity_files (id,activity_id,status) SELECT ?,?,'pending' WHERE NOT EXISTS(SELECT 1 FROM activity_files WHERE activity_id=? AND format IN ('fit','gpx')) ON CONFLICT(activity_id,format) DO NOTHING",
      )
        .bind(`${id}_fit`, id, id)
        .run();
      if (previous && previous.source_hash !== hash)
        await env.DB.prepare(
          "UPDATE activity_files SET status='pending' WHERE activity_id=?",
        )
          .bind(id)
          .run();
    }
    count++;
  }
  return { count, activityIds, hasMore: raw.length === 50 };
}

export async function archiveActivity(
  env: Env,
  row: Connection,
  activityId: string,
): Promise<void> {
  const activity = await env.DB.prepare(
    "SELECT a.id,a.source_hash,a.start_time_utc FROM activities a JOIN provider_connections c ON c.id=a.connection_id WHERE a.id=? AND c.user_id=?",
  )
    .bind(activityId, row.user_id)
    .first<{ id: string; source_hash: string; start_time_utc: string }>();
  if (!activity) throw new ServiceError("NOT_FOUND", 404);
  try {
    const { bytes, format } = extractActivityFile(
      await readProvider<Uint8Array<ArrayBuffer>>(env, row, "file", {
        id: activity.id,
      }),
      Math.min(Number(env.MAX_FIT_BYTES) || 16_777_216, 33_554_432),
    );
    // Validate before advertising a file as ready. Hash is part of the immutable key,
    // so an edited activity never silently changes the old object's identity.
    const parsed = await parseActivityRecords(bytes);
    let track: TrackGeometry;
    try {
      track = generateTrack(parsed);
    } catch (error) {
      track = trackError(safeCode(error));
    }
    if (track.status === "ready" && track.segments) {
      const point = decodeTrack(track.segments)[0]?.[0];
      if (point)
        await saveWeatherLocation(
          env,
          activityId,
          activity.start_time_utc,
          {
            startLatitude: point[1],
            startLongitude: point[0],
          },
          true,
        );
    }
    const hash = await sha256(bytes);
    const key = `health/${row.user_id}/activities/${activity.id}/${hash}.${format}`;
    await env.FIT_BUCKET.put(key, bytes, {
      httpMetadata: {
        contentType:
          format === "gpx" ? "application/gpx+xml" : "application/octet-stream",
      },
      customMetadata: { sha256: hash, sourceHash: activity.source_hash },
    });
    const stored = await env.FIT_BUCKET.head(key);
    if (
      !stored ||
      stored.size !== bytes.length ||
      stored.customMetadata?.sha256 !== hash
    )
      throw new ServiceError("R2_VERIFICATION_FAILED", 502);
    const ready = () =>
      env.DB.prepare(
        "UPDATE activity_files SET status='ready',r2_key=?,sha256=?,size_bytes=?,format=?,error_code=NULL WHERE activity_id=? AND format IN ('fit','gpx') AND EXISTS(SELECT 1 FROM activities a JOIN provider_connections c ON c.id=a.connection_id WHERE a.id=activity_files.activity_id AND c.user_id=? AND a.source_hash=?)",
      ).bind(
        key,
        hash,
        bytes.length,
        format,
        activityId,
        row.user_id,
        activity.source_hash,
      );
    try {
      const results = await env.DB.batch([
        ready(),
        trackStatement(
          env,
          row.user_id,
          activityId,
          hash,
          track,
          crypto.randomUUID(),
          { sourceHash: activity.source_hash },
        ),
      ]);
      if (!results[0]!.meta.changes)
        throw new ServiceError("ACTIVITY_CHANGED", 409);
    } catch (error) {
      // A derived summary must never make an otherwise valid archive unavailable.
      const saved = await ready().run();
      if (!saved.meta.changes) throw new ServiceError("ACTIVITY_CHANGED", 409);
      if (error instanceof ServiceError && error.code === "ACTIVITY_CHANGED")
        throw error;
    }
  } catch (error) {
    await env.DB.prepare(
      "UPDATE activity_files SET status='error',error_code=? WHERE activity_id=? AND EXISTS(SELECT 1 FROM activities a WHERE a.id=activity_files.activity_id AND a.source_hash=?)",
    )
      .bind(safeCode(error), activityId, activity.source_hash)
      .run();
    throw error;
  }
}

async function optionalData(
  env: Env,
  row: Connection,
  operation: ProviderOperation,
  date: string,
): Promise<{ data: unknown; status: string }> {
  try {
    const data = await readProvider(env, row, operation, { date });
    const empty =
      data == null ||
      (Array.isArray(data)
        ? data.length === 0
        : typeof data === "object" && Object.keys(data).length === 0);
    return { data, status: empty ? "unavailable" : "available" };
  } catch (error) {
    if (
      error instanceof ServiceError &&
      ["PROVIDER_DATA_UNAVAILABLE", "PROVIDER_BLOCKED"].includes(error.code)
    )
      return {
        data: null,
        status: error.code === "PROVIDER_BLOCKED" ? "forbidden" : "unavailable",
      };
    throw error;
  }
}
async function saveDaily(
  env: Env,
  table: "daily_health" | "training_metrics",
  row: Connection,
  date: string,
  values: Record<string, string | number | null>,
  sources: Record<string, string>,
  fieldSource: Record<string, string>,
) {
  const now = new Date().toISOString();
  const previous = await env.DB.prepare(
    `SELECT availability,fetched_at FROM ${table} WHERE connection_id=? AND local_date=?`,
  )
    .bind(row.id, date)
    .first<{ availability: string; fetched_at: string }>();
  let old: Record<string, { fetchedAt?: string }> = {};
  try {
    old = JSON.parse(previous?.availability || "{}");
  } catch {
    /* Old metadata may be absent. */
  }
  const availability = Object.fromEntries(
    Object.entries(sources).map(([source, status]) => [
      source,
      {
        status,
        fetchedAt:
          status === "available"
            ? now
            : old[source]?.fetchedAt || previous?.fetched_at || null,
      },
    ]),
  );
  const fields = Object.keys(values);
  const hasData = Object.values(sources).some(
    (status) => status === "available",
  );
  await env.DB.prepare(
    `INSERT INTO ${table} (connection_id,local_date,${fields.join(",")},fetched_at,availability) VALUES (${Array(
      fields.length + 4,
    )
      .fill("?")
      .join(
        ",",
      )}) ON CONFLICT(connection_id,local_date) DO UPDATE SET ${fields.map((field) => `${field}=CASE WHEN ? THEN excluded.${field} ELSE ${table}.${field} END`).join(",")},fetched_at=CASE WHEN ? THEN excluded.fetched_at ELSE ${table}.fetched_at END,availability=excluded.availability`,
  )
    .bind(
      row.id,
      date,
      ...Object.values(values),
      now,
      JSON.stringify(availability),
      ...fields.map((field) =>
        Number(sources[fieldSource[field]!] === "available"),
      ),
      Number(hasData),
    )
    .run();
  return {
    count: 1,
    unavailableSources: Object.entries(sources)
      .filter(([, status]) => status !== "available")
      .map(([source, status]) => `${source}:${status}`),
    unavailable: Object.values(sources).some(
      (status) => status !== "available",
    ),
  };
}
export async function syncHealthDay(env: Env, row: Connection, date: string) {
  const summary = await optionalData(env, row, "health", date);
  const sleep = await optionalData(env, row, "sleep", date);
  const hrv = await optionalData(env, row, "hrv", date);
  const stress = await optionalData(env, row, "stress", date);
  return saveDaily(
    env,
    "daily_health",
    row,
    date,
    {
      ...mapHealth(summary.data, sleep.data, hrv.data),
      ...mapStress(stress.data),
    },
    {
      summary: summary.status,
      sleep: sleep.status,
      hrv: hrv.status,
      stress: stress.status,
    },
    {
      steps: "summary",
      resting_hr: "summary",
      stress: "summary",
      stress_min: "stress",
      stress_max: "stress",
      body_battery: "summary",
      body_battery_min: "summary",
      body_battery_max: "summary",
      distance_m: "summary",
      sleep_seconds: "sleep",
      sleep_score: "sleep",
      hrv: "hrv",
      hrv_weekly_avg: "hrv",
      hrv_baseline_low: "hrv",
      hrv_baseline_high: "hrv",
    },
  );
}
export async function syncTrainingDay(env: Env, row: Connection, date: string) {
  const status = await optionalData(env, row, "training", date);
  const vo2 = await optionalData(env, row, "vo2max", date);
  const readiness = await optionalData(env, row, "readiness", date);
  return saveDaily(
    env,
    "training_metrics",
    row,
    date,
    mapTraining(status.data, vo2.data, readiness.data),
    { status: status.status, vo2: vo2.status, readiness: readiness.status },
    {
      vo2max: "vo2",
      readiness: "readiness",
      training_load: "status",
      training_load_optimal_low: "status",
      training_load_optimal_high: "status",
      training_status: "status",
    },
  );
}
export async function syncDevicesRecords(
  env: Env,
  row: Connection,
  date: string,
) {
  const devices = await optionalData(env, row, "devices", date);
  const records = await optionalData(env, row, "records", date);
  const now = new Date().toISOString();
  for (const raw of Array.isArray(devices.data)
    ? devices.data.slice(0, 100)
    : []) {
    const device = object(raw);
    const id = String(device.deviceId ?? device.unitId ?? "");
    if (!id) continue;
    await env.DB.prepare(
      "INSERT INTO devices VALUES (?,?,?,?) ON CONFLICT(connection_id,external_device_id) DO UPDATE SET model=excluded.model,last_seen_at=excluded.last_seen_at",
    )
      .bind(
        row.id,
        id,
        text(device.productDisplayName || device.deviceTypePk, "Garmin"),
        now,
      )
      .run();
  }
  for (const raw of Array.isArray(records.data)
    ? records.data.slice(0, 200)
    : []) {
    const record = object(raw);
    const id = String(record.id ?? record.personalRecordId ?? "");
    if (!id) continue;
    await env.DB.prepare(
      "INSERT INTO personal_records VALUES (?,?,?,?,?,?,?) ON CONFLICT(connection_id,external_id) DO UPDATE SET value=excluded.value,recorded_at=excluded.recorded_at,fetched_at=excluded.fetched_at",
    )
      .bind(
        row.id,
        id,
        String(record.typeId ?? record.type ?? "other"),
        number(record.value),
        text(record.unit) || null,
        text(record.actStartDateTimeInGMT) || null,
        now,
      )
      .run();
  }
  return { count: 1 };
}
