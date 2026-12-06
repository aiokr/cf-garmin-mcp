import type { Env } from "../env";
import type { Connection } from "../durable-objects/garmin-auth";
import { ServiceError, safeCode } from "../lib/errors";
import { base64, unbase64 } from "../lib/crypto";
import { getActivity, getActivityFile } from "./queries";
import { buildFitDetails } from "./fit";
import { parseActivityRecords } from "./activity-file";
import { startSync } from "./sync";
import {
  generateTrack,
  trackError,
  TRACK_GENERATOR_VERSION,
  type TrackGeometry,
} from "./track-geometry";
import type {
  TrackDisplay,
  RouteSummary,
  TrackItem,
  TrackStatus,
} from "../../../../packages/shared/src";
import { decodeTrack } from "../../../../packages/shared/src";
export { generateTrack, TRACK_GENERATOR_VERSION } from "./track-geometry";
export type TrackRange = { start?: string; end?: string };
const joins = `FROM activities a JOIN provider_connections c ON c.id=a.connection_id
LEFT JOIN activity_files f ON f.activity_id=a.id AND f.format IN ('fit','gpx')
LEFT JOIN activity_tracks t ON t.activity_id=a.id`;
const state = `CASE WHEN f.status IS NULL OR f.status<>'ready' OR f.sha256 IS NULL THEN 'not_archived'
WHEN t.activity_id IS NULL OR t.source_sha256<>f.sha256 OR t.generator_version<>${TRACK_GENERATOR_VERSION} THEN 'pending' ELSE t.status END`;
const rangeSql = (range: TrackRange) => ({
  sql:
    (range.start ? " AND a.local_date>=?" : "") +
    (range.end ? " AND a.local_date<=?" : ""),
  values: [
    ...(range.start ? [range.start] : []),
    ...(range.end ? [range.end] : []),
  ],
});
type TrackRow = {
  id: string;
  current_status: RouteSummary["status"];
  sha256: string | null;
  generator_version: number | null;
  segments_json: string | null;
  bbox_json: string | null;
  original_point_count: number | null;
  point_count: number | null;
  segment_count: number | null;
  tolerance_m: number | null;
  error_code: string | null;
  updated_at: string | null;
};
function projection(row: TrackRow): RouteSummary {
  const valid = !["not_archived", "pending"].includes(row.current_status),
    ready = row.current_status === "ready";
  return {
    activityId: row.id,
    status: row.current_status,
    encoding: "polyline5",
    generatorVersion: TRACK_GENERATOR_VERSION,
    sourceSha256: row.current_status === "not_archived" ? null : row.sha256,
    segments: ready ? JSON.parse(row.segments_json!) : null,
    bbox: ready ? JSON.parse(row.bbox_json!) : null,
    originalPointCount: valid ? row.original_point_count : null,
    pointCount: valid ? row.point_count : null,
    segmentCount: valid ? row.segment_count : null,
    toleranceM: ready ? row.tolerance_m : null,
    errorCode: row.current_status === "error" ? row.error_code : null,
    updatedAt: valid ? row.updated_at : null,
  };
}
export async function trackSummary(env: Env, userId: string, id: string) {
  const row = await env.DB.prepare(
    `SELECT a.id,f.sha256,t.*,${state} current_status ${joins} WHERE a.id=? AND c.user_id=?`,
  )
    .bind(id, userId)
    .first<TrackRow>();
  if (!row) throw new ServiceError("ACTIVITY_NOT_FOUND", 404);
  return projection(row);
}
// Explicit Owner action: show the available route and lazily fill its D1 summary.
export async function loadActivityTrack(
  env: Env,
  userId: string,
  id: string,
): Promise<TrackDisplay> {
  const summary = await trackSummary(env, userId, id);
  if (summary.status === "ready")
    return {
      status: "ready",
      source: "DB",
      segments: decodeTrack(summary.segments!),
    };
  if (summary.status === "no_gps" || summary.status === "not_archived")
    return {
      status: summary.status,
      source: summary.status === "no_gps" ? "DB" : null,
      segments: [],
    };
  const activity = await getActivity(env, userId, id);
  const { bytes, file } = await getActivityFile(env, userId, id);
  const sourceFormat = file.format === "gpx" ? "GPX" : "Fit";
  const parsed = await parseActivityRecords(bytes);
  let geometry: TrackGeometry;
  try {
    geometry = generateTrack(parsed);
  } catch (error) {
    geometry = trackError(safeCode(error));
  }
  try {
    await trackStatement(
      env,
      userId,
      id,
      file.sha256,
      geometry,
      crypto.randomUUID(),
      { sourceHash: activity.source_hash },
    ).run();
  } catch {
    /* The requested FIT route remains usable if persistence needs a retry. */
  }
  const current = await env.DB.prepare(
    "SELECT f.id FROM activity_files f JOIN activities a ON a.id=f.activity_id JOIN provider_connections c ON c.id=a.connection_id WHERE a.id=? AND c.user_id=? AND a.source_hash=? AND f.format IN ('fit','gpx') AND f.status='ready' AND f.sha256=?",
  )
    .bind(id, userId, activity.source_hash, file.sha256)
    .first();
  if (!current) throw new ServiceError("ACTIVITY_CHANGED", 409);
  if (geometry.status === "ready")
    return {
      status: "ready",
      source: sourceFormat,
      segments: decodeTrack(geometry.segments!),
    };
  if (geometry.status === "no_gps")
    return { status: "no_gps", source: sourceFormat, segments: [] };
  if (file.format === "gpx")
    throw new ServiceError(geometry.errorCode || "TRACK_LIMIT_EXCEEDED", 422);
  const raw = buildFitDetails(parsed).track;
  return raw.length >= 2
    ? { status: "ready", source: sourceFormat, segments: [raw] }
    : { status: "no_gps", source: sourceFormat, segments: [] };
}
export async function trackPage(
  env: Env,
  userId: string,
  options: TrackRange & {
    sportType?: string;
    search?: string;
    limit?: number;
    cursor?: string;
  },
) {
  const range = rangeSql(options),
    values: (string | number)[] = [userId, ...range.values];
  let where = `c.user_id=?${range.sql} AND (${state})='ready'`;
  if (options.sportType) {
    where += " AND a.sport_type=?";
    values.push(options.sportType);
  }
  if (options.search) {
    where += " AND instr(lower(a.name),lower(?))>0";
    values.push(options.search);
  }
  const context = JSON.stringify([
    userId,
    TRACK_GENERATOR_VERSION,
    options.start || "",
    options.end || "",
    options.sportType || "",
    options.search || "",
  ]);
  if (options.cursor) {
    try {
      const cursor = JSON.parse(
        new TextDecoder().decode(unbase64(options.cursor)),
      );
      if (
        cursor.context !== context ||
        typeof cursor.date !== "string" ||
        !Number.isFinite(Date.parse(cursor.date)) ||
        typeof cursor.id !== "string" ||
        !/^\d+$/.test(cursor.id)
      )
        throw new Error();
      where += " AND (a.start_time_utc<? OR (a.start_time_utc=? AND a.id<?))";
      values.push(cursor.date, cursor.date, cursor.id);
    } catch {
      throw new ServiceError("INVALID_CURSOR");
    }
  }
  const limit = Math.max(1, Math.min(options.limit || 50, 100));
  const rows = (
    await env.DB.prepare(
      `SELECT a.id,a.start_time_utc,a.local_date,a.sport_type,a.distance_m,f.sha256,t.*,${state} current_status ${joins} WHERE ${where} ORDER BY a.start_time_utc DESC,a.id DESC LIMIT ?`,
    )
      .bind(...values, limit + 1)
      .all<
        TrackRow & {
          start_time_utc: string;
          local_date: string;
          sport_type: string;
          distance_m: number | null;
        }
      >()
  ).results;
  const items: TrackItem[] = [];
  let itemBytes = 0;
  let nextCursor: string | null = null;
  const cursorFor = (row: (typeof rows)[number]) =>
    base64(
      new TextEncoder().encode(
        JSON.stringify({ context, date: row.start_time_utc, id: row.id }),
      ),
    );
  for (const row of rows) {
    const item: TrackItem = {
      activityId: row.id,
      startTimeUtc: row.start_time_utc,
      localDate: row.local_date,
      sportType: row.sport_type,
      distanceM: row.distance_m,
      summary: projection(row),
    };
    const currentBytes = new TextEncoder().encode(JSON.stringify(item)).length;
    // Include cursor/envelope overhead in the byte limit, not just geometry.
    if (
      items.length >= limit ||
      itemBytes +
        currentBytes +
        items.length +
        new TextEncoder().encode(
          JSON.stringify({ items: [], nextCursor: cursorFor(row) }),
        ).length >
        1_048_576
    ) {
      if (!items.length) throw new ServiceError("TRACK_LIMIT_EXCEEDED", 413);
      nextCursor = cursorFor(rows[items.length - 1]!);
      break;
    }
    items.push(item);
    itemBytes += currentBytes;
  }
  return { items, nextCursor };
}
export async function trackStatus(
  env: Env,
  userId: string,
  options: TrackRange = {},
): Promise<TrackStatus> {
  const range = rangeSql(options);
  const rows = (
    await env.DB.prepare(
      `SELECT (${state}) status,COUNT(*) n,SUM(CASE WHEN t.attempts<3 AND t.next_retry_at IS NOT NULL THEN 1 ELSE 0 END) retryable ${joins} WHERE c.user_id=?${range.sql} GROUP BY (${state})`,
    )
      .bind(userId, ...range.values)
      .all<{ status: keyof TrackStatus; n: number; retryable: number }>()
  ).results;
  const result: TrackStatus = {
    ready: 0,
    no_gps: 0,
    pending: 0,
    error: 0,
    not_archived: 0,
    retryable: 0,
    terminal: 0,
    total: 0,
    latestRun: null,
  };
  for (const row of rows) {
    if (
      ["ready", "no_gps", "pending", "error", "not_archived"].includes(
        row.status,
      )
    )
      (result[row.status] as number) = row.n;
    result.total += row.n;
    if (row.status === "error") result.retryable = row.retryable;
  }
  result.terminal = result.error - result.retryable;
  result.latestRun = await env.DB.prepare(
    "SELECT r.id,r.status,r.counts,r.error_code FROM sync_runs r JOIN provider_connections c ON c.id=r.connection_id WHERE c.user_id=? AND r.stream='tracks' ORDER BY r.started_at DESC,r.id DESC LIMIT 1",
  )
    .bind(userId)
    .first();
  return result;
}
const candidate = `f.status='ready' AND f.sha256 IS NOT NULL AND (t.generator_version IS NULL OR t.generator_version<=${TRACK_GENERATOR_VERSION}) AND (t.activity_id IS NULL OR t.source_sha256<>f.sha256 OR t.generator_version<${TRACK_GENERATOR_VERSION} OR t.status='pending' OR (t.status='error' AND t.attempts<3 AND t.next_retry_at IS NOT NULL AND t.next_retry_at<=?))`;
export async function trackCandidates(
  env: Env,
  userId: string,
  range: TrackRange = {},
) {
  const filter = rangeSql(range);
  return (
    await env.DB.prepare(
      `SELECT a.id,f.sha256 ${joins} WHERE c.user_id=?${filter.sql} AND ${candidate} ORDER BY a.start_time_utc DESC,a.id DESC LIMIT 20`,
    )
      .bind(userId, ...filter.values, new Date().toISOString())
      .all<{ id: string; sha256: string }>()
  ).results;
}
// Current ready FIT + owner + optional source/run snapshot are checked in the same D1 transaction.
export function trackStatement(
  env: Env,
  userId: string,
  id: string,
  hash: string,
  result: TrackGeometry,
  attemptKey: string,
  guard: { sourceHash?: string; runId?: string } = {},
) {
  const permanent = [
    "TRACK_LIMIT_EXCEEDED",
    "TRACK_COMPLEXITY_LIMIT",
    "FIT_INTEGRITY_FAILED",
    "FIT_RECORD_LIMIT",
    "FIT_TOO_LARGE",
    "GPX_TOO_LARGE",
    "GPX_RECORD_LIMIT",
    "GPX_INTEGRITY_FAILED",
    "GPX_NO_TRACK_POINTS",
  ].includes(result.errorCode || "");
  const now = new Date().toISOString();
  const retry =
    result.status === "error" && !permanent
      ? new Date(Date.now() + 5 * 60_000).toISOString()
      : null;
  return env.DB.prepare(
    `INSERT INTO activity_tracks(activity_id,source_sha256,generator_version,status,segments_json,bbox_json,original_point_count,point_count,segment_count,tolerance_m,error_code,attempts,next_retry_at,last_attempt_key,updated_at)
SELECT a.id,?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? ${joins}
WHERE a.id=? AND c.user_id=? AND f.status='ready' AND f.sha256=?
${guard.sourceHash ? " AND a.source_hash=?" : ""}${guard.runId ? " AND EXISTS(SELECT 1 FROM sync_runs r WHERE r.id=? AND r.status='running')" : ""}
ON CONFLICT(activity_id) DO UPDATE SET source_sha256=excluded.source_sha256,generator_version=excluded.generator_version,status=excluded.status,segments_json=excluded.segments_json,bbox_json=excluded.bbox_json,original_point_count=excluded.original_point_count,point_count=excluded.point_count,segment_count=excluded.segment_count,tolerance_m=excluded.tolerance_m,error_code=excluded.error_code,
attempts=CASE WHEN excluded.status<>'error' THEN 0 WHEN activity_tracks.source_sha256=excluded.source_sha256 AND activity_tracks.generator_version=excluded.generator_version THEN activity_tracks.attempts+1 ELSE 1 END,
next_retry_at=CASE WHEN excluded.next_retry_at IS NULL THEN NULL WHEN activity_tracks.source_sha256=excluded.source_sha256 AND activity_tracks.generator_version=excluded.generator_version AND activity_tracks.attempts>=2 THEN NULL WHEN activity_tracks.source_sha256=excluded.source_sha256 AND activity_tracks.generator_version=excluded.generator_version AND activity_tracks.attempts=1 THEN ? ELSE excluded.next_retry_at END,
last_attempt_key=excluded.last_attempt_key,updated_at=excluded.updated_at
WHERE activity_tracks.generator_version<=excluded.generator_version
AND (activity_tracks.last_attempt_key IS NULL OR activity_tracks.last_attempt_key<>excluded.last_attempt_key)
AND NOT(excluded.status='error' AND activity_tracks.source_sha256=excluded.source_sha256 AND activity_tracks.generator_version=excluded.generator_version AND activity_tracks.status IN ('ready','no_gps'))`,
  ).bind(
    hash,
    TRACK_GENERATOR_VERSION,
    result.status,
    result.segments ? JSON.stringify(result.segments) : null,
    result.bbox ? JSON.stringify(result.bbox) : null,
    result.originalPointCount,
    result.pointCount,
    result.segmentCount,
    result.toleranceM,
    result.errorCode,
    result.status === "error" ? 1 : 0,
    retry,
    attemptKey,
    now,
    id,
    userId,
    hash,
    ...(guard.sourceHash ? [guard.sourceHash] : []),
    ...(guard.runId ? [guard.runId] : []),
    new Date(Date.now() + 30 * 60_000).toISOString(),
  );
}
export async function rebuildTrack(
  env: Env,
  userId: string,
  item: { id: string; sha256: string },
  runId: string,
) {
  let activity: Awaited<ReturnType<typeof getActivity>>;
  try {
    activity = await getActivity(env, userId, item.id);
  } catch (error) {
    if (error instanceof ServiceError && error.status === 404)
      return { status: "skipped" };
    throw error;
  }
  const attemptKey = `${runId}:${item.id}:${item.sha256}:${TRACK_GENERATOR_VERSION}`;
  // Workflow replays reuse the committed result, including error attempts.
  const previous = await env.DB.prepare(
    `SELECT t.status ${joins} WHERE a.id=? AND c.user_id=? AND f.status='ready' AND f.sha256=? AND t.source_sha256=f.sha256 AND t.generator_version=? AND t.last_attempt_key=?`,
  )
    .bind(item.id, userId, item.sha256, TRACK_GENERATOR_VERSION, attemptKey)
    .first<{ status: string }>();
  if (previous) return { status: previous.status };
  let result: TrackGeometry;
  try {
    const { bytes, file } = await getActivityFile(env, userId, item.id);
    if (file.sha256 !== item.sha256) return { status: "skipped" };
    result = generateTrack(await parseActivityRecords(bytes));
  } catch (error) {
    result = trackError(safeCode(error));
  }
  const saved = await trackStatement(
    env,
    userId,
    item.id,
    item.sha256,
    result,
    attemptKey,
    { sourceHash: activity.source_hash, runId },
  ).run();
  return { status: saved.meta.changes ? result.status : "skipped" };
}
export async function startTracks(
  env: Env,
  userId: string,
  range: TrackRange = {},
) {
  const row = await env.DB.prepare(
    "SELECT * FROM provider_connections WHERE user_id=? ORDER BY last_verified_at DESC,id DESC LIMIT 1",
  )
    .bind(userId)
    .first<Connection>();
  if (!row) throw new ServiceError("CONNECTION_NOT_FOUND", 404);
  return startSync(
    env,
    row,
    "tracks",
    range.start || "0001-01-01",
    range.end || "9999-12-31",
    "backfill",
  );
}
export async function retryTracks(env: Env, userId: string, range: TrackRange) {
  const active = await env.DB.prepare(
    "SELECT id FROM sync_runs WHERE stream='tracks' AND status IN ('queued','running')",
  ).first();
  if (active) throw new ServiceError("SYNC_STREAM_BUSY", 409);
  const filter = rangeSql(range);
  const reset = await env.DB.prepare(
    `UPDATE activity_tracks SET status='pending',error_code=NULL,attempts=0,next_retry_at=NULL,last_attempt_key=NULL,updated_at=? WHERE activity_id IN (SELECT a.id ${joins} WHERE c.user_id=?${filter.sql} AND (${state})='error') AND NOT EXISTS(SELECT 1 FROM sync_runs WHERE stream='tracks' AND status IN ('queued','running'))`,
  )
    .bind(new Date().toISOString(), userId, ...filter.values)
    .run();
  const run = await startTracks(env, userId, range);
  return { reset: reset.meta.changes, runId: run.id };
}
