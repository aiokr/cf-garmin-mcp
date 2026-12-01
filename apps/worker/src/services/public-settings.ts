import type { Env } from "../env";
import {
  publicSettingsSchema,
  type PublicSettings,
  type PrivacyZone,
  type LngLat,
} from "../../../../packages/shared/src";

export async function publicSettings(
  env: Env,
  userId: string,
): Promise<PublicSettings> {
  const row = await env.DB.prepare(
    "SELECT * FROM public_settings WHERE user_id=?",
  )
    .bind(userId)
    .first<{
      publish_pace: number;
      publish_heart_rate: number;
      publish_tracks: number;
      privacy_zones_json: string;
      public_title: string;
    }>();
  return publicSettingsSchema.parse({
    publicTitle: row?.public_title ?? "Activity Log",
    publishPace: row ? Boolean(row.publish_pace) : true,
    publishHeartRate: Boolean(row?.publish_heart_rate),
    publishTracks: Boolean(row?.publish_tracks),
    privacyZones: row ? JSON.parse(row.privacy_zones_json) : [],
  });
}

export async function savePublicSettings(
  env: Env,
  userId: string,
  settings: PublicSettings,
) {
  await env.DB.prepare(
    `INSERT INTO public_settings (user_id,publish_pace,publish_heart_rate,publish_tracks,privacy_zones_json,public_title)
    VALUES (?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET public_title=excluded.public_title,publish_pace=excluded.publish_pace,
    publish_heart_rate=excluded.publish_heart_rate,publish_tracks=excluded.publish_tracks,privacy_zones_json=excluded.privacy_zones_json`,
  )
    .bind(
      userId,
      Number(settings.publishPace),
      Number(settings.publishHeartRate),
      Number(settings.publishTracks),
      JSON.stringify(settings.privacyZones),
      settings.publicTitle,
    )
    .run();
}

function inside(point: LngLat, zone: PrivacyZone) {
  const rad = Math.PI / 180;
  const lat = (point[1] - zone.latitude) * rad;
  const lon = (point[0] - zone.longitude) * rad;
  const a =
    Math.sin(lat / 2) ** 2 +
    Math.cos(point[1] * rad) *
      Math.cos(zone.latitude * rad) *
      Math.sin(lon / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(Math.min(1, a))) <= zone.radiusM;
}

/** Trim only contiguous endpoint portions; preserve later transits and segment gaps. */
export function trimPrivateEndpoints(
  segments: LngLat[][],
  zones: PrivacyZone[],
): LngLat[][] {
  const points = segments.flat();
  let start = 0,
    end = points.length;
  while (start < end && zones.some((zone) => inside(points[start]!, zone)))
    start++;
  while (end > start && zones.some((zone) => inside(points[end - 1]!, zone)))
    end--;
  let offset = 0;
  return segments
    .map((segment) => {
      const result = segment.slice(
        Math.max(0, start - offset),
        Math.max(0, end - offset),
      );
      offset += segment.length;
      return result;
    })
    .filter((segment) => segment.length >= 2);
}

/** No public track delivery until that feature is introduced. Future callers must use this guard. */
export function publicTrackSegments(
  segments: LngLat[][],
  settings: PublicSettings,
): LngLat[][] {
  return settings.publishTracks
    ? trimPrivateEndpoints(segments, settings.privacyZones)
    : [];
}
