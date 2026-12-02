import { Hono } from "hono";
import { z } from "zod";
import type { Env } from "../env";
import { SPORT_GROUPS } from "../../../../packages/shared/src";
import { sportGroupClause } from "../services/sport-groups";
import type { PublicActivity } from "../../../../packages/shared/src";
import { APP_TIMEZONE } from "../config";
import {
  activityHeatmap,
  activityTypes,
  dateSchema,
  ownerConnection,
} from "../services/queries";
import { dateInZone } from "../services/sync";
import { base64, unbase64, sha256 } from "../lib/crypto";
import { ServiceError } from "../lib/errors";
import { publicSettings } from "../services/public-settings";
import { publicOverview } from "../services/public-overview";
import {
  activityThumbnail,
  THUMBNAIL_CACHE_CONTROL,
  THUMBNAIL_VERSION,
} from "../services/activity-thumbnail";

export const publicRoutes = new Hono<{
  Bindings: Env;
  Variables: { requestId: string };
}>();
const PAGE_SIZE = 16;
const filters = z.object({
  year: z.coerce.number().int().min(1970).max(9999).optional(),
  sport: z.string().min(1).max(60).optional(),
  sportGroup: z.enum(SPORT_GROUPS).optional(),
});
const pageQuery = filters
  .extend({
    start: dateSchema.optional(),
    end: dateSchema.optional(),
    cursor: z.string().max(2048).optional(),
  })
  .refine((q) => !q.start || !q.end || q.start <= q.end);
async function ownerId(env: Env) {
  const state = await env.DB.prepare(
    "SELECT owner_user_id FROM instance_state WHERE id=1",
  ).first<{ owner_user_id: string | null }>();
  return state?.owner_user_id ?? null;
}

publicRoutes.get("/appearance", async (c) => {
  const settings = await publicSettings(c.env, (await ownerId(c.env)) ?? "");
  return c.json({
    data: { title: settings.publicTitle },
    requestId: c.get("requestId"),
  });
});
publicRoutes.get("/overview", async (c) => {
  const parsed = filters.safeParse(c.req.query());
  if (!parsed.success) throw new ServiceError("INVALID_INPUT");
  return c.json({
    data: await publicOverview(
      c.env,
      (await ownerId(c.env)) ?? "",
      dateInZone(APP_TIMEZONE),
      parsed.data.sportGroup ?? null,
    ),
    requestId: c.get("requestId"),
  });
});
publicRoutes.get("/heatmap", async (c) => {
  const parsed = filters.safeParse(c.req.query());
  if (!parsed.success) throw new ServiceError("INVALID_INPUT");
  const id = await ownerId(c.env);
  const today = dateInZone(APP_TIMEZONE);
  // An uninitialized instance has no connections; never use an owner supplied by a visitor.
  const data = await activityHeatmap(
    c.env,
    id ?? "",
    parsed.data.year ?? null,
    today,
    parsed.data.sport ?? null,
    parsed.data.sportGroup ?? null,
  );
  const settings = await publicSettings(c.env, id ?? "");
  const running = await c.env.DB.prepare(
    `SELECT COUNT(*) AS count, SUM(a.distance_m) AS distanceM,
      SUM(CASE WHEN a.distance_m>0 AND a.duration_s>0 THEN a.distance_m END) AS validDistanceM,
      SUM(CASE WHEN a.distance_m>0 AND a.duration_s>0 THEN a.duration_s END) AS validDurationS
     FROM activities a JOIN provider_connections c ON c.id=a.connection_id
     WHERE c.user_id=? AND a.local_date BETWEEN ? AND ?
       AND instr(lower(a.sport_type),'running')>0 AND (? IS NULL OR a.sport_type=?)
       AND ${sportGroupClause(parsed.data.sportGroup ?? null)}`,
  )
    .bind(
      id ?? "",
      data.start,
      data.end < today ? data.end : today,
      parsed.data.sport ?? null,
      parsed.data.sport ?? null,
    )
    .first<{
      count: number;
      distanceM: number | null;
      validDistanceM: number | null;
      validDurationS: number | null;
    }>();
  data.summary = {
    runningCount: running?.count ?? 0,
    runningDistanceM: running?.count ? running.distanceM : 0,
    ...(settings.publishPace
      ? {
          averagePaceSecondsPerKm:
            running?.validDistanceM && running.validDurationS
              ? (running.validDurationS / running.validDistanceM) * 1000
              : null,
        }
      : {}),
  };
  const connection = id ? await ownerConnection(c.env, id) : null;
  const records = connection
    ? (
        await c.env.DB.prepare(
          "SELECT type,value,unit FROM personal_records WHERE connection_id=? AND value>0 ORDER BY fetched_at DESC,external_id DESC LIMIT 200",
        )
          .bind(connection.id)
          .all<{ type: string; value: number; unit: string | null }>()
      ).results
    : [];
  // Garmin running PR type IDs and canonical units:
  // https://github.com/cyberjunky/python-garminconnect/blob/0.3.13/garminconnect/__init__.py#L1652
  const recordTypes = {
    "1": "1k",
    "3": "5k",
    "4": "10k",
    "5": "half",
    "6": "marathon",
  } as const;
  const fastestTimes: NonNullable<
    NonNullable<typeof data.runningRecords>["fastestTimes"]
  > = { "1k": null, "5k": null, "10k": null, half: null, marathon: null };
  let longestDistanceM: number | null = null;
  for (const record of records) {
    const unit = record.unit?.toLowerCase().trim();
    if (record.type === "7" && longestDistanceM === null) {
      if (!unit || ["m", "meter", "meters"].includes(unit))
        longestDistanceM = record.value;
      else if (["km", "kilometer", "kilometers"].includes(unit))
        longestDistanceM = record.value * 1000;
      continue;
    }
    const key = recordTypes[record.type as keyof typeof recordTypes];
    if (!key || fastestTimes[key] !== null) continue;
    if (!unit || ["s", "sec", "second", "seconds"].includes(unit))
      fastestTimes[key] = record.value;
    else if (["ms", "millisecond", "milliseconds"].includes(unit))
      fastestTimes[key] = record.value / 1000;
  }
  if (longestDistanceM === null) {
    const longest = await c.env.DB.prepare(
      "SELECT MAX(a.distance_m) AS distance FROM activities a JOIN provider_connections c ON c.id=a.connection_id WHERE c.user_id=? AND a.local_date<=? AND instr(lower(a.sport_type),'running')>0 AND a.distance_m>0",
    )
      .bind(id ?? "", today)
      .first<{ distance: number | null }>();
    longestDistanceM = longest?.distance ?? null;
  }
  if (!parsed.data.sportGroup || parsed.data.sportGroup === "running")
    data.runningRecords = {
      longestDistanceM,
      ...(settings.publishPace ? { fastestTimes } : {}),
    };
  return c.json({ data, requestId: c.get("requestId") });
});

publicRoutes.get("/sports", async (c) => {
  const id = await ownerId(c.env);
  return c.json({
    data: id ? await activityTypes(c.env, id) : [],
    requestId: c.get("requestId"),
  });
});

publicRoutes.get("/activities/:id/thumbnail.svg", async (c) => {
  const owner = await ownerId(c.env);
  if (!owner) throw new ServiceError("ACTIVITY_NOT_FOUND", 404);
  const settings = await publicSettings(c.env, owner);
  if (!settings.publishTracks && !settings.publishHeartRate)
    throw new ServiceError("ACTIVITY_NOT_FOUND", 404);
  const activity = await c.env.DB.prepare(
    "SELECT a.id FROM activities a JOIN provider_connections p ON p.id=a.connection_id WHERE a.id=? AND p.user_id=? AND a.local_date<=?",
  )
    .bind(c.req.param("id"), owner, dateInZone(APP_TIMEZONE))
    .first();
  if (!activity) throw new ServiceError("ACTIVITY_NOT_FOUND", 404);
  const image = await activityThumbnail(
    c.env,
    owner,
    c.req.param("id"),
    settings,
  );
  return c.body(image, 200, {
    "Content-Type": "image/svg+xml; charset=utf-8",
    "Cache-Control": image.includes('data-unavailable="true"')
      ? "private, no-store"
      : THUMBNAIL_CACHE_CONTROL,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  });
});

publicRoutes.get("/activities", async (c) => {
  const parsed = pageQuery.safeParse(c.req.query());
  if (!parsed.success) throw new ServiceError("INVALID_INPUT");
  const query = parsed.data;
  const id = await ownerId(c.env);
  const today = dateInZone(APP_TIMEZONE);
  const clauses = [
    "c.user_id=?",
    "a.local_date<=?",
    sportGroupClause(query.sportGroup ?? null),
  ];
  const settings = await publicSettings(c.env, id ?? "");
  const visibility = {
    publishPace: settings.publishPace,
    publishHeartRate: settings.publishHeartRate,
  };
  const values: (string | number)[] = [id ?? "", today];
  if (query.year !== undefined) {
    if (query.cursor) throw new ServiceError("INVALID_INPUT");
    clauses.push("a.local_date>=? AND a.local_date<=?");
    values.push(`${query.year}-01-01`, `${query.year}-12-31`);
  }
  for (const [column, operator, value] of [
    ["a.local_date", ">=", query.start],
    ["a.local_date", "<=", query.end],
    ["a.sport_type", "=", query.sport],
  ] as const) {
    if (value !== undefined) {
      clauses.push(`${column}${operator}?`);
      values.push(value);
    }
  }
  const context = JSON.stringify([
    query.start ?? "",
    query.end ?? "",
    query.sport ?? "",
    ...(query.sportGroup ? [query.sportGroup] : []),
  ]);
  const countQuery = c.env.DB.prepare(
    `SELECT COUNT(*) AS total FROM activities a JOIN provider_connections c ON c.id=a.connection_id WHERE ${clauses.join(" AND ")}`,
  ).bind(...values);
  if (query.cursor) {
    const cursorSchema = z.object({
      date: dateSchema,
      id: z.string().min(1).max(100),
      context: z.literal(context),
    });
    let cursor: z.infer<typeof cursorSchema>;
    try {
      cursor = cursorSchema.parse(
        JSON.parse(new TextDecoder().decode(unbase64(query.cursor))),
      );
    } catch {
      throw new ServiceError("INVALID_CURSOR");
    }
    clauses.push("(a.local_date<? OR (a.local_date=? AND a.id<?))");
    values.push(cursor.date, cursor.date, cursor.id);
  }
  // Only publish explicitly enabled performance fields; keep account metadata and GPS private.
  const [pageResult, count, yearRange] = await Promise.all([
    c.env.DB.prepare(
      `SELECT a.id,a.name,a.sport_type,a.eventType,a.local_date,a.duration_s,a.distance_m,a.source_hash,f.sha256 AS fit_hash,
       CASE WHEN ${settings.publishPace ? 1 : 0}=1 THEN a.avg_speed_mps ELSE NULL END AS avg_speed_mps,
       CASE WHEN ${settings.publishHeartRate ? 1 : 0}=1 THEN a.avg_hr ELSE NULL END AS avg_hr
     FROM activities a JOIN provider_connections c ON c.id=a.connection_id
     LEFT JOIN activity_files f ON f.activity_id=a.id AND f.format IN ('fit','gpx') AND f.status='ready'
     WHERE ${clauses.join(" AND ")} ORDER BY a.local_date DESC,a.id DESC ${query.year === undefined ? `LIMIT ${PAGE_SIZE + 1}` : ""}`,
    )
      .bind(...values)
      .all<PublicActivity & { source_hash: string; fit_hash: string | null }>(),
    countQuery.first<{ total: number }>(),
    c.env.DB.prepare(
      "SELECT MIN(a.local_date) AS first_date FROM activities a JOIN provider_connections c ON c.id=a.connection_id WHERE c.user_id=? AND a.local_date<=?",
    )
      .bind(id ?? "", today)
      .first<{ first_date: string | null }>(),
  ]);
  const rows = pageResult.results;
  const totalPages = Math.ceil((count?.total ?? 0) / PAGE_SIZE);
  const items = await Promise.all(
    (query.year === undefined ? rows.slice(0, PAGE_SIZE) : rows).map(
      async ({ source_hash, fit_hash, ...row }) => {
        if (!settings.publishPace) delete row.avg_speed_mps;
        if (!settings.publishHeartRate) delete row.avg_hr;
        const revision = await sha256(
          JSON.stringify([
            THUMBNAIL_VERSION,
            source_hash,
            fit_hash,
            settings.publishTracks,
            settings.publishHeartRate,
            settings.privacyZones,
          ]),
        );
        row.thumbnailRevision = revision;
        if (settings.publishTracks || settings.publishHeartRate) {
          row.thumbnailUrl = `/api/public/activities/${encodeURIComponent(row.id)}/thumbnail.svg?v=${revision}`;
        }
        return row;
      },
    ),
  );
  const last = items.at(-1);
  const nextCursor =
    query.year === undefined && rows.length > PAGE_SIZE && last
      ? base64(
          new TextEncoder().encode(
            JSON.stringify({ date: last.local_date, id: last.id, context }),
          ),
        )
      : null;
  return c.json({
    data: {
      items,
      nextCursor,
      visibility,
      totalPages: query.year === undefined ? totalPages : items.length ? 1 : 0,
      firstYear: Number(
        yearRange?.first_date?.slice(0, 4) ?? today.slice(0, 4),
      ),
    },
    requestId: c.get("requestId"),
  });
});
