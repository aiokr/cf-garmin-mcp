import type { Env } from "../env";
import { sha256 } from "../lib/crypto";
import { ServiceError } from "../lib/errors";
import { getActivity, getActivityFile } from "./queries";
import type { FitRecords } from "./fit";
import { parseActivityRecords } from "./activity-file";
import { generateTrack } from "./track-geometry";
import {
  decodeTrack,
  type LngLat,
  type PublicSettings,
} from "../../../../packages/shared/src";
import { publicTrackSegments } from "./public-settings";

export const THUMBNAIL_VERSION = 6;
export const THUMBNAIL_CACHE_CONTROL = "private, max-age=2419200";
const TAU = Math.PI * 2;
const fmt = (n: number) => n.toFixed(2);
const point = (radius: number, angle: number) =>
  `${fmt(128 + radius * Math.cos(angle))},${fmt(128 + radius * Math.sin(angle))}`;

// Match the activity heatmap's sport families. SVGs remain legible on either theme.
function sportColor(sport: string) {
  const value = sport.toLowerCase();
  if (value.includes("running")) return "#8279d2";
  if (value.includes("swimming")) return "#4697d3";
  if (/cycling|biking/.test(value)) return "#4caa80";
  if (/hiking|walking/.test(value)) return "#d7a51d";
  if (/strength|weight_training/.test(value)) return "#df6c75";
  return "#74859f";
}
function svg(kind: string, color: string, body: string, unavailable = false) {
  // At the maximum 72px display size, circular thumbnails get 6px more space per side.
  const viewBox = kind === "gps" ? "0 0 256 256" : "-25.6 -25.6 307.2 307.2";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="${viewBox}" role="img" data-kind="${kind}"${unavailable ? ' data-unavailable="true"' : ""}><title>tripress-svg</title><g fill="none" stroke="${color}" stroke-linecap="round" stroke-linejoin="round">${body}</g></svg>`;
}
export function emptyThumbnail(sport: string, unavailable = false) {
  return svg(
    "empty",
    sportColor(sport),
    '<circle cx="128" cy="128" r="36" stroke-width="2" stroke-dasharray="3 9" opacity=".45"/><circle cx="128" cy="128" r="4" fill="currentColor" stroke="none" opacity=".45"/>',
    unavailable,
  );
}

export function routeThumbnail(segments: LngLat[][], sport: string): string {
  // Unwrap each segment relative to the same origin before fitting the local plane.
  const origin = segments[0]![0]![0];
  const latitudes = segments.flatMap((s) => s.map((p) => p[1]));
  const latitude = (Math.min(...latitudes) + Math.max(...latitudes)) / 2;
  const cosine = Math.max(0.000001, Math.cos((latitude * Math.PI) / 180));
  const projected = segments.map((segment) => {
    let previous = origin;
    return segment.map(([longitude, lat]): LngLat => {
      const lon =
        previous + ((((longitude - previous + 540) % 360) + 360) % 360) - 180;
      previous = lon;
      return [(lon - origin) * cosine, -lat];
    });
  });
  const points = projected.flat();
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]);
  const left = Math.min(...xs),
    right = Math.max(...xs);
  const top = Math.min(...ys),
    bottom = Math.max(...ys);
  const scale = 208 / Math.max(right - left, bottom - top, 1e-9);
  const path = projected
    .map((segment) =>
      segment
        .map(
          ([x, y], i) =>
            `${i ? "L" : "M"}${fmt(128 + (x - (left + right) / 2) * scale)},${fmt(128 + (y - (top + bottom) / 2) * scale)}`,
        )
        .join(" "),
    )
    .join(" ");
  return svg("gps", sportColor(sport), `<path d="${path}" stroke-width="5"/>`);
}

const timestamp = (value: unknown): number | null =>
  value instanceof Date && Number.isFinite(value.getTime())
    ? value.getTime()
    : null;

export function heartRateThumbnail(
  parsed: FitRecords,
  sport: string,
  startTime: string,
  duration: number | null,
): string {
  const records = parsed.records
    .map((r) => ({
      time: timestamp(r.timestamp),
      hr:
        typeof r.heart_rate === "number" &&
        Number.isFinite(r.heart_rate) &&
        r.heart_rate > 0 &&
        r.heart_rate < 255
          ? r.heart_rate
          : null,
    }))
    .filter((r): r is { time: number; hr: number | null } => r.time !== null)
    .sort((a, b) => a.time - b.time);
  if (!records.some((r) => r.hr !== null)) return emptyThumbnail(sport);
  const sessionStarts = parsed.sessions
    .map((s) => timestamp(s.start_time))
    .filter((t): t is number => t !== null);
  const start = sessionStarts.length
    ? Math.min(...sessionStarts)
    : Number.isFinite(Date.parse(startTime))
      ? Date.parse(startTime)
      : records[0]!.time;
  const sessionEnd = Math.max(
    ...parsed.sessions.map((s) => {
      const t = timestamp(s.start_time);
      return t !== null &&
        typeof s.total_elapsed_time === "number" &&
        Number.isFinite(s.total_elapsed_time)
        ? t + s.total_elapsed_time * 1000
        : 0;
    }),
    0,
  );
  const end = Math.max(
    sessionEnd,
    records.at(-1)!.time,
    start + (duration && Number.isFinite(duration) ? duration * 1000 : 0),
    start + 1000,
  );
  const elapsed = end - start;
  // Fixed absolute BPM scale, shared by the curve and the 70 BPM reference circle.
  const radius = (hr: number) => 12 + Math.min(1, Math.max(0, hr / 220)) * 64;
  // Compress pauses and unavailable HR out of both layers using one shared timeline.
  const timerEvents = parsed.events
    .filter(
      (e) =>
        e.event === "timer" &&
        [
          "start",
          "stop",
          "stop_all",
          "stop_disable",
          "stop_disable_all",
        ].includes(String(e.event_type)),
    )
    .map((e) => ({
      time: timestamp(e.timestamp),
      active: e.event_type === "start",
    }))
    .filter((e): e is { time: number; active: boolean } => e.time !== null)
    .sort((a, b) => a.time - b.time);
  let eventIndex = 0,
    active = true;
  const valid = records.filter((r): r is { time: number; hr: number } => {
    while (
      eventIndex < timerEvents.length &&
      timerEvents[eventIndex]!.time <= r.time
    )
      active = timerEvents[eventIndex++]!.active;
    return active && r.hr !== null && r.time >= start && r.time <= end;
  });
  if (!valid.length) return emptyThumbnail(sport);
  const count = Math.min(360, valid.length);
  const samples = Array.from({ length: count }, (_, index) => {
    const first = Math.floor((index * valid.length) / count);
    const last = Math.floor(((index + 1) * valid.length) / count);
    let total = 0;
    for (let i = first; i < last; i++) total += valid[i]!.hr;
    return total / (last - first);
  });
  let curve = "",
    outer = "";
  for (const [index, hr] of samples.entries()) {
    const from = (TAU * index) / samples.length - Math.PI / 2;
    curve += `${index ? "L" : "M"}${point(radius(hr), from)} `;
    const band = hr < 100 ? 0 : hr < 120 ? 1 : hr < 140 ? 2 : hr < 160 ? 3 : 4;
    const inner = 91,
      outerRadius = 98 + band * 6;
    // Split a lone slice into semicircles: one SVG arc cannot draw 360 degrees.
    const pieces = samples.length === 1 ? 2 : 1;
    for (let piece = 0; piece < pieces; piece++) {
      const a = (TAU * (index + piece / pieces)) / samples.length - Math.PI / 2;
      const b =
        (TAU * (index + (piece + 1) / pieces)) / samples.length - Math.PI / 2;
      outer += `<path d="M${point(inner, a)} L${point(outerRadius, a)} A${outerRadius},${outerRadius} 0 ${b - a > Math.PI ? 1 : 0} 1 ${point(outerRadius, b)} L${point(inner, b)} A${inner},${inner} 0 ${b - a > Math.PI ? 1 : 0} 0 ${point(inner, a)} Z" fill="${sportColor(sport)}" fill-opacity="${0.28 + band * 0.18}" stroke="none"/>`;
    }
  }
  const innerCurve =
    samples.length === 1
      ? `<circle cx="128" cy="128" r="${fmt(radius(samples[0]!))}" stroke-width="2.5"/>`
      : `<path d="${curve}Z" stroke-width="2.5"/>`;
  const core =
    elapsed < 3600000
      ? '<circle cx="128" cy="128" r="3" fill="' +
        sportColor(sport) +
        '" stroke="none"/>'
      : '<circle cx="128" cy="128" r="5" stroke-width="2"/>';
  return svg(
    "heart-rate",
    sportColor(sport),
    `<circle cx="128" cy="128" r="${fmt(radius(70))}" stroke-dasharray="2 5" opacity=".3"/>${outer}${innerCurve}${core}`,
  );
}

export function generateActivityThumbnail(
  parsed: FitRecords,
  sport: string,
  start: string,
  duration: number | null,
  settings?: PublicSettings,
) {
  if (!settings || settings.publishTracks) {
    const track = generateTrack(parsed);
    if (track.status === "ready") {
      const segments = settings
        ? publicTrackSegments(decodeTrack(track.segments!), settings)
        : decodeTrack(track.segments!);
      if (segments.length) return routeThumbnail(segments, sport);
    }
  }
  return !settings || settings.publishHeartRate
    ? heartRateThumbnail(parsed, sport, start, duration)
    : emptyThumbnail(sport);
}

export async function activityThumbnail(
  env: Env,
  userId: string,
  id: string,
  settings?: PublicSettings,
): Promise<string> {
  const activity = await getActivity(env, userId, id);
  const file = await env.DB.prepare(
    "SELECT sha256 FROM activity_files WHERE activity_id=? AND format IN ('fit','gpx') AND status='ready'",
  )
    .bind(id)
    .first<{ sha256: string }>();
  if (!file?.sha256) return emptyThumbnail(activity.sport_type, true);
  const fingerprint = await sha256(
    JSON.stringify([
      file.sha256,
      activity.source_hash,
      activity.sport_type,
      activity.start_time_utc,
      activity.duration_s,
      settings
        ? [
            settings.publishTracks,
            settings.publishHeartRate,
            settings.privacyZones,
          ]
        : null,
    ]),
  );
  const key = `thumbnails/${encodeURIComponent(userId)}/${encodeURIComponent(id)}/${settings ? "public" : "owner"}/v${THUMBNAIL_VERSION}/${fingerprint}.svg`;
  const cached = await env.FIT_BUCKET.get(key);
  if (cached) return cached.text();
  const source = await getActivityFile(env, userId, id);
  if (source.file.sha256 !== file.sha256)
    throw new ServiceError("ACTIVITY_CHANGED", 409);
  const result = generateActivityThumbnail(
    await parseActivityRecords(source.bytes),
    activity.sport_type,
    activity.start_time_utc,
    activity.duration_s,
    settings,
  );
  // Never attach an old render to a changed activity or archive.
  const current = await env.DB.prepare(
    "SELECT a.id FROM activities a JOIN provider_connections c ON c.id=a.connection_id JOIN activity_files f ON f.activity_id=a.id WHERE a.id=? AND c.user_id=? AND a.source_hash=? AND f.format IN ('fit','gpx') AND f.status='ready' AND f.sha256=?",
  )
    .bind(id, userId, activity.source_hash, file.sha256)
    .first();
  if (!current) throw new ServiceError("ACTIVITY_CHANGED", 409);
  await env.FIT_BUCKET.put(key, result, {
    httpMetadata: {
      contentType: "image/svg+xml",
      cacheControl: THUMBNAIL_CACHE_CONTROL,
    },
  });
  return result;
}
