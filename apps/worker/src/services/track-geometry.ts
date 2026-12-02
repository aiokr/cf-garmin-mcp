import {
  encodePolyline,
  decodePolyline,
  trackBounds,
  type LngLat,
  type TrackBbox,
} from "../../../../packages/shared/src";
import { fitDegrees, type FitRecords } from "./fit";
import { ServiceError } from "../lib/errors";

export const TRACK_GENERATOR_VERSION = 1;
export const TRACK_LIMITS = {
  tolerance: 5,
  maxTolerance: 50,
  points: 4096,
  segments: 256,
  bytes: 65536,
  gapSeconds: 120,
  jumpM: 500,
  jumpSpeed: 100,
  dedupM: 0.05,
  evaluations: 2_000_000,
};
export type TrackGeometry = {
  status: "ready" | "no_gps" | "error";
  segments: string[] | null;
  bbox: TrackBbox | null;
  originalPointCount: number | null;
  pointCount: number | null;
  segmentCount: number | null;
  toleranceM: number | null;
  errorCode: string | null;
};
const radians = Math.PI / 180,
  radius = 6371008.8;
const wrap = (value: number) => ((value + 540) % 360) - 180;
function angle(a: LngLat, b: LngLat) {
  const lat = (b[1] - a[1]) * radians,
    lon = wrap(b[0] - a[0]) * radians;
  const h =
    Math.sin(lat / 2) ** 2 +
    Math.cos(a[1] * radians) *
      Math.cos(b[1] * radians) *
      Math.sin(lon / 2) ** 2;
  return 2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}
function bearing(a: LngLat, b: LngLat) {
  const d = wrap(b[0] - a[0]) * radians,
    lat = a[1] * radians,
    end = b[1] * radians;
  return Math.atan2(
    Math.sin(d) * Math.cos(end),
    Math.cos(lat) * Math.sin(end) - Math.sin(lat) * Math.cos(end) * Math.cos(d),
  );
}
function lineDistance(p: LngLat, a: LngLat, b: LngLat) {
  const length = angle(a, b),
    distance = angle(a, p);
  if (length < 1e-12 || length >= Math.PI - 1e-8)
    return Math.min(distance, angle(b, p)) * radius;
  const direction = bearing(a, p) - bearing(a, b);
  const along = Math.atan2(
    Math.sin(distance) * Math.cos(direction),
    Math.cos(distance),
  );
  if (along <= 0) return distance * radius;
  if (along >= length) return angle(b, p) * radius;
  return (
    Math.abs(
      Math.asin(
        Math.max(-1, Math.min(1, Math.sin(distance) * Math.sin(direction))),
      ),
    ) * radius
  );
}
const time = (value: unknown): number | null =>
  value instanceof Date && Number.isFinite(value.getTime())
    ? value.getTime()
    : null;
function simplify(
  points: LngLat[],
  tolerance: number,
  budget: { remaining: number },
): LngLat[] {
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [start, end] = stack.pop()!;
    let farthest = -1,
      max = tolerance;
    for (let i = start + 1; i < end; i++) {
      if (--budget.remaining < 0)
        throw new ServiceError("TRACK_COMPLEXITY_LIMIT", 422);
      const d = lineDistance(points[i]!, points[start]!, points[end]!);
      if (d > max) {
        max = d;
        farthest = i;
      }
    }
    if (farthest !== -1) {
      keep[farthest] = 1;
      stack.push([farthest, end], [start, farthest]);
    }
  }
  return points.filter((_, i) => keep[i]);
}
function distinct(points: LngLat[], epsilon: number): LngLat[] {
  const result: LngLat[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    if (!result.length || angle(result.at(-1)!, p) * radius > epsilon)
      result.push(p);
    else if (i === points.length - 1 && result.length > 1)
      result[result.length - 1] = p;
  }
  return result;
}
export function trackError(errorCode: string): TrackGeometry {
  return {
    status: "error",
    segments: null,
    bbox: null,
    originalPointCount: null,
    pointCount: null,
    segmentCount: null,
    toleranceM: null,
    errorCode,
  };
}
export function generateTrack(
  parsed: FitRecords,
  overrides: Partial<typeof TRACK_LIMITS> = {},
): TrackGeometry {
  const limits = { ...TRACK_LIMITS, ...overrides };
  const boundaries = [
    ...parsed.sessions.map((s) => time(s.start_time)),
    ...parsed.events
      .filter(
        (e) =>
          e.event === "timer" &&
          ["stop", "stop_all", "stop_disable", "stop_disable_all"].includes(
            String(e.event_type),
          ),
      )
      .map((e) => time(e.timestamp)),
  ]
    .filter((t): t is number => t !== null)
    .sort((a, b) => a - b);
  let boundary = 0,
    originalPointCount = 0,
    previousTime: number | null = null;
  let current: LngLat[] = [];
  let previousSegment: unknown;
  const segments: LngLat[][] = [];
  const finish = () => {
    const clean = distinct(current, limits.dedupM);
    if (clean.length >= 2) segments.push(clean);
    current = [];
    previousTime = null;
  };
  for (const record of parsed.records) {
    if (
      current.length &&
      record._segment !== undefined &&
      record._segment !== previousSegment
    )
      finish();
    previousSegment = record._segment;
    const lat = fitDegrees(record.position_lat, 90),
      lon = fitDegrees(record.position_long, 180),
      timestamp = time(record.timestamp);
    if (lat === null || lon === null) {
      finish();
      continue;
    }
    originalPointCount++;
    const point: LngLat = [lon, lat];
    let crossesBoundary = false;
    if (timestamp !== null)
      while (
        boundary < boundaries.length &&
        boundaries[boundary]! <= timestamp
      ) {
        if (previousTime !== null && boundaries[boundary]! > previousTime)
          crossesBoundary = true;
        boundary++;
      }
    if (current.length) {
      const dt =
        timestamp !== null && previousTime !== null
          ? (timestamp - previousTime) / 1000
          : null;
      const distance = angle(current.at(-1)!, point) * radius;
      if (
        crossesBoundary ||
        (dt !== null &&
          (dt < 0 ||
            dt > limits.gapSeconds ||
            (dt > 0 &&
              distance > limits.jumpM &&
              distance / dt > limits.jumpSpeed)))
      )
        finish();
    }
    current.push(point);
    previousTime = timestamp;
  }
  finish();
  const empty: TrackGeometry = {
    status: "no_gps",
    segments: null,
    bbox: null,
    originalPointCount,
    pointCount: 0,
    segmentCount: 0,
    toleranceM: null,
    errorCode: null,
  };
  if (!segments.length) return empty;
  if (segments.length > limits.segments)
    throw new ServiceError("TRACK_LIMIT_EXCEEDED", 422);
  const budget = { remaining: limits.evaluations };
  let tolerance = limits.tolerance;
  for (;;) {
    let pointCount = 0;
    const encoded = segments
      .map((segment) => {
        const simplified = simplify(segment, tolerance, budget);
        const quantized = distinct(
          simplified.map(([lon, lat]) => [
            Math.round(lon * 1e5) / 1e5,
            Math.round(lat * 1e5) / 1e5,
          ]),
          0,
        );
        if (quantized.length >= 2) pointCount += quantized.length;
        return quantized.length >= 2
          ? encodePolyline(quantized.map(([lon, lat]) => [lat, lon]))
          : null;
      })
      .filter((s): s is string => s !== null);
    if (!encoded.length) return empty;
    if (
      pointCount <= limits.points &&
      new TextEncoder().encode(JSON.stringify(encoded)).length <= limits.bytes
    ) {
      const points = encoded.flatMap((s) =>
        decodePolyline(s, limits.points).map(([lat, lon]): LngLat => [
          lon,
          lat,
        ]),
      );
      return {
        status: "ready",
        segments: encoded,
        bbox: trackBounds(points),
        originalPointCount,
        pointCount: points.length,
        segmentCount: encoded.length,
        toleranceM: tolerance,
        errorCode: null,
      };
    }
    if (tolerance >= limits.maxTolerance)
      throw new ServiceError("TRACK_LIMIT_EXCEEDED", 422);
    tolerance = Math.min(limits.maxTolerance, tolerance * 2);
  }
}
