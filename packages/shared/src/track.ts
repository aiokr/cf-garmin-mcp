export type LngLat = [longitude: number, latitude: number];
export type TrackBbox = {
  west: number;
  south: number;
  east: number;
  north: number;
  crossesAntimeridian: boolean;
};
export type RouteSummary = {
  activityId: string;
  status: "not_archived" | "pending" | "ready" | "no_gps" | "error";
  encoding: "polyline5";
  generatorVersion: number;
  sourceSha256: string | null;
  segments: string[] | null;
  originalPointCount: number | null;
  pointCount: number | null;
  segmentCount: number | null;
  toleranceM: number | null;
  bbox: TrackBbox | null;
  errorCode: string | null;
  updatedAt: string | null;
};
export type TrackItem = {
  activityId: string;
  startTimeUtc: string;
  localDate: string;
  sportType: string;
  distanceM: number | null;
  summary: RouteSummary;
};
export type TrackStatus = {
  ready: number;
  no_gps: number;
  pending: number;
  error: number;
  not_archived: number;
  retryable: number;
  terminal: number;
  total: number;
  latestRun: {
    id: string;
    status: string;
    counts: number;
    error_code: string | null;
  } | null;
};
// Codec boundary uses [latitude, longitude], GeoJSON uses [longitude, latitude].
export function encodePolyline(points: [number, number][]): string {
  let lat = 0,
    lon = 0,
    result = "";
  const write = (delta: number) => {
    let value = delta < 0 ? -delta * 2 - 1 : delta * 2;
    while (value >= 32) {
      result += String.fromCharCode((value % 32) + 95);
      value = Math.floor(value / 32);
    }
    result += String.fromCharCode(value + 63);
  };
  for (const [latitude, longitude] of points) {
    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180
    )
      throw new Error("INVALID_POLYLINE");
    const nextLat = Math.round(latitude * 1e5),
      nextLon = Math.round(longitude * 1e5);
    write(nextLat - lat);
    write(nextLon - lon);
    lat = nextLat;
    lon = nextLon;
  }
  return result;
}
export function decodePolyline(
  encoded: string,
  maxPoints = 4096,
): [number, number][] {
  if (encoded.length > 65536) throw new Error("INVALID_POLYLINE");
  let index = 0,
    lat = 0,
    lon = 0;
  const read = () => {
    let value = 0,
      factor = 1;
    for (let group = 0; group < 6; group++) {
      if (index >= encoded.length) throw new Error("INVALID_POLYLINE");
      const byte = encoded.charCodeAt(index++) - 63;
      if (byte < 0 || byte > 63) throw new Error("INVALID_POLYLINE");
      value += (byte % 32) * factor;
      if (byte < 32) return value % 2 ? -(value + 1) / 2 : value / 2;
      factor *= 32;
    }
    throw new Error("INVALID_POLYLINE");
  };
  const points: [number, number][] = [];
  while (index < encoded.length) {
    lat += read();
    lon += read();
    if (
      Math.abs(lat) > 9000000 ||
      Math.abs(lon) > 18000000 ||
      points.length >= maxPoints
    )
      throw new Error("INVALID_POLYLINE");
    points.push([lat / 1e5, lon / 1e5]);
  }
  return points;
}
export function decodeTrack(segments: string[]): LngLat[][] {
  return segments.map((segment) =>
    decodePolyline(segment).map(([lat, lon]) => [lon, lat] as LngLat),
  );
}
// Smallest circular longitude interval; crossing the date line has west > east.
export function trackBounds(points: LngLat[]): TrackBbox {
  if (!points.length) throw new Error("EMPTY_TRACK");
  const longitudes = points.map((p) => p[0]).sort((a, b) => a - b);
  let gap = -1,
    start = 0;
  for (let i = 0; i < longitudes.length; i++) {
    const next = (i + 1) % longitudes.length;
    const distance =
      longitudes[next]! + (next === 0 ? 360 : 0) - longitudes[i]!;
    if (distance > gap) {
      gap = distance;
      start = next;
    }
  }
  const west = longitudes[start]!,
    east = longitudes[(start + longitudes.length - 1) % longitudes.length]!;
  let south = 90,
    north = -90;
  for (const p of points) {
    south = Math.min(south, p[1]);
    north = Math.max(north, p[1]);
  }
  return { west, east, south, north, crossesAntimeridian: west > east };
}
// Unwrap each segment into the same world copy without joining separate segments.
export function displayTrack(segments: LngLat[][]): {
  segments: LngLat[][];
  bounds: TrackBbox | null;
} {
  const points = segments.flat();
  if (!points.length) return { segments: [], bounds: null };
  const bounds = trackBounds(points);
  const center =
    (bounds.west + bounds.east + (bounds.crossesAntimeridian ? 360 : 0)) / 2;
  const result = segments.map((segment) => {
    let previous = center;
    return segment.map(([lon, lat]): LngLat => {
      const longitude = lon + 360 * Math.round((previous - lon) / 360);
      previous = longitude;
      return [longitude, lat];
    });
  });
  return { segments: result, bounds };
}

export type TrackDisplay = {
  source: "Fit" | "GPX" | "DB" | null;
  status: "ready" | "no_gps" | "not_archived";
  segments: LngLat[][];
};
