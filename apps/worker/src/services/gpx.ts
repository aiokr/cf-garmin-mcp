import { SaxesParser } from "saxes";
import { ServiceError } from "../lib/errors";
import type { FitRecords } from "./fit";

const GPX_NAMESPACES = new Set([
  "",
  "http://www.topografix.com/GPX/1/0",
  "http://www.topografix.com/GPX/1/1",
]);
const numeric = (
  value: string | undefined,
  low = -Infinity,
  high = Infinity,
) => {
  if (!value?.trim()) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= low && n <= high ? n : null;
};
const distance = (a: Record<string, unknown>, b: Record<string, unknown>) => {
  const rad = Math.PI / 180;
  const lat1 = Number(a.position_lat) * rad,
    lat2 = Number(b.position_lat) * rad;
  const h =
    Math.sin((lat2 - lat1) / 2) ** 2 +
    Math.cos(lat1) *
      Math.cos(lat2) *
      Math.sin(
        ((Number(b.position_long) - Number(a.position_long)) * rad) / 2,
      ) **
        2;
  return 6371008.8 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
};

/** GPX tracks/routes become the same bounded record model consumed by FIT charts and geometry. */
export function parseGpx(bytes: Uint8Array<ArrayBuffer>): FitRecords {
  if (bytes.length > 32 * 1024 * 1024)
    throw new ServiceError("GPX_TOO_LARGE", 413);
  try {
    const encoding =
      bytes[0] === 0xff && bytes[1] === 0xfe
        ? "utf-16le"
        : bytes[0] === 0xfe && bytes[1] === 0xff
          ? "utf-16be"
          : "utf-8";
    const xml = new TextDecoder(encoding, {
      fatal: true,
      ignoreBOM: false,
    }).decode(bytes);
    const parser = new SaxesParser({ xmlns: true });
    const stack: { local: string; uri: string; text: string }[] = [];
    const tracks: Record<string, unknown>[] = [],
      routes: Record<string, unknown>[] = [];
    let point: Record<string, unknown> | null = null,
      pointDepth = 0;
    let segment = 0,
      points = 0,
      nodes = 0,
      root = false;
    parser.on("doctype", () => {
      throw new ServiceError("GPX_INTEGRITY_FAILED", 502);
    });
    parser.on("opentag", (tag) => {
      if (++nodes > 2_000_000 || stack.length >= 64)
        throw new ServiceError("GPX_RECORD_LIMIT", 413);
      if (!stack.length) {
        if (tag.local !== "gpx" || !GPX_NAMESPACES.has(tag.uri))
          throw new ServiceError("GPX_INTEGRITY_FAILED", 502);
        root = true;
      }
      stack.push({ local: tag.local, uri: tag.uri, text: "" });
      if (!GPX_NAMESPACES.has(tag.uri)) return;
      const path = stack.map((n) => n.local).join("/");
      const corePath = stack.every((n) => GPX_NAMESPACES.has(n.uri));
      if (corePath && (path === "gpx/trk/trkseg" || path === "gpx/rte"))
        segment++;
      if (
        corePath &&
        (path === "gpx/trk/trkseg/trkpt" || path === "gpx/rte/rtept")
      ) {
        if (++points > 200_000) throw new ServiceError("GPX_RECORD_LIMIT", 413);
        const lat = numeric(tag.attributes.lat?.value, -90, 90),
          lon = numeric(tag.attributes.lon?.value, -180, 180);
        point = { _segment: segment };
        if (lat !== null && lon !== null) {
          point.position_lat = lat;
          point.position_long = lon;
        }
        pointDepth = stack.length;
      }
    });
    const text = (value: string) => {
      const node = stack.at(-1);
      if (point && node && node.text.length < 128)
        node.text += value.slice(0, 128 - node.text.length);
    };
    parser.on("text", text);
    parser.on("cdata", text);
    parser.on("closetag", (tag) => {
      const node = stack.at(-1)!;
      if (point && stack.length > pointDepth) {
        const direct =
          stack.length === pointDepth + 1 && GPX_NAMESPACES.has(tag.uri);
        const extension = stack
          .slice(pointDepth)
          .some((n) => n.local === "extensions" && GPX_NAMESPACES.has(n.uri));
        if (
          direct &&
          tag.local === "time" &&
          /(?:Z|[+-]\d{2}:\d{2})$/i.test(node.text.trim())
        ) {
          const time = Date.parse(node.text.trim());
          if (Number.isFinite(time)) point.timestamp = new Date(time);
        }
        const field =
          direct && tag.local === "ele"
            ? "altitude"
            : (direct || extension) && tag.local === "speed"
              ? "speed"
              : extension &&
                  ["hr", "heartrate"].includes(tag.local.toLowerCase())
                ? "heart_rate"
                : extension &&
                    ["cad", "cadence"].includes(tag.local.toLowerCase())
                  ? "cadence"
                  : extension &&
                      ["power", "watts"].includes(tag.local.toLowerCase())
                    ? "power"
                    : null;
        if (field) {
          const n = numeric(
            node.text,
            field === "altitude" ? -12000 : 0,
            field === "heart_rate" ? 254 : field === "cadence" ? 255 : Infinity,
          );
          if (n !== null && !(field === "heart_rate" && n === 0))
            point[field] = n;
        }
      }
      if (point && stack.length === pointDepth) {
        (tag.local === "trkpt" ? tracks : routes).push(point);
        point = null;
      }
      stack.pop();
    });
    parser.write(xml).close();
    const records = tracks.length ? tracks : routes;
    if (!root || !records.length)
      throw new ServiceError("GPX_NO_TRACK_POINTS", 422);
    let total = 0,
      previous: Record<string, unknown> | undefined;
    for (const r of records) {
      if (
        typeof r.position_lat !== "number" ||
        typeof r.position_long !== "number"
      ) {
        previous = undefined;
        continue;
      }
      if (previous && previous._segment === r._segment) {
        const dt =
          previous.timestamp instanceof Date && r.timestamp instanceof Date
            ? (r.timestamp.getTime() - previous.timestamp.getTime()) / 1000
            : null;
        const meters = distance(previous, r);
        if (
          dt === null ||
          (dt > 0 && dt <= 120 && !(meters > 500 && meters / dt > 100))
        ) {
          total += meters;
          if (dt !== null && r.speed === undefined) r.speed = meters / dt;
        }
      }
      r.distance = total;
      previous = r;
    }
    return { records, laps: [], sessions: [], events: [] };
  } catch (error) {
    if (error instanceof ServiceError) throw error;
    throw new ServiceError("GPX_INTEGRITY_FAILED", 502);
  }
}
