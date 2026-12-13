import { applicationOrigin } from "../lib/origin";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Env } from "../env";
import { verifyMcpToken, requireScopes, type McpPrincipal } from "../auth/mcp";
import { ServiceError, safeCode } from "../lib/errors";
import {
  activityPage,
  activityTypes,
  getActivity,
  activityDetails,
  dateRows,
  dateSchema,
  rangeSchema,
  defaultRange,
  ownerConnection,
} from "../services/queries";

const period = z
  .object({ start: dateSchema.optional(), end: dateSchema.optional() })
  .strict();
const activityId = z
  .object({
    id: z
      .string()
      .regex(/^\d{1,24}$/)
      .describe(
        "Original Garmin activityId as a decimal string, identical to query_activities items[].id; no connection prefix.",
      ),
  })
  .strict();
const activityQuery = z
  .object({
    startDate: dateSchema
      .describe(
        "Inclusive local start date (YYYY-MM-DD); defaults to 6 days before today in Asia/Shanghai.",
      )
      .optional(),
    endDate: dateSchema
      .describe(
        "Inclusive local end date (YYYY-MM-DD); defaults to today in Asia/Shanghai.",
      )
      .optional(),
    activitiesType: z
      .string()
      .min(1)
      .max(60)
      .describe("Exact Garmin sport_type, for example running or cycling.")
      .optional(),
    minDistanceKm: z
      .number()
      .nonnegative()
      .describe("Inclusive minimum distance in kilometres.")
      .optional(),
    maxDistanceKm: z
      .number()
      .nonnegative()
      .describe("Inclusive maximum distance in kilometres.")
      .optional(),
    minDurationMinutes: z
      .number()
      .nonnegative()
      .describe("Inclusive minimum duration in minutes.")
      .optional(),
    maxDurationMinutes: z
      .number()
      .nonnegative()
      .describe("Inclusive maximum duration in minutes.")
      .optional(),
    maxAveragePace: z
      .number()
      .positive()
      .describe(
        "Maximum average pace in minutes per kilometre, derived from avg_speed_mps; 6 means 6:00/km or faster. Activities with missing or nonpositive speed are excluded.",
      )
      .optional(),
    limit: z
      .number()
      .int()
      .min(1)
      .max(50)
      .default(20)
      .describe("Number of records per page; defaults to 20, maximum 50."),
    cursor: z
      .string()
      .max(2048)
      .describe(
        "Pass the previous nextCursor unchanged, keeping all filters unchanged.",
      )
      .optional(),
  })
  .strict()
  .refine(
    (input) =>
      input.minDistanceKm === undefined ||
      input.maxDistanceKm === undefined ||
      input.minDistanceKm <= input.maxDistanceKm,
  )
  .refine(
    (input) =>
      input.minDurationMinutes === undefined ||
      input.maxDurationMinutes === undefined ||
      input.minDurationMinutes <= input.maxDurationMinutes,
  );
type Tool = {
  name: string;
  description: string;
  scopes: string[];
  schema: z.ZodObject;
  run: (
    input: Record<string, unknown>,
    principal: McpPrincipal,
  ) => Promise<unknown>;
};

function tools(env: Env): Tool[] {
  const range = (input: Record<string, unknown>, days = 30) => {
    const defaults = defaultRange(env, days);
    const result = rangeSchema.safeParse({
      start: input.start || defaults.start,
      end: input.end || defaults.end,
    });
    if (!result.success) throw new ServiceError("INVALID_DATE_RANGE");
    return result.data;
  };
  const activityProjection = (
    value: Record<string, unknown>,
    principal: McpPrincipal,
  ) => {
    const { source_hash: _hash, ...activity } = value;
    if (!principal.scopes.includes("location:read")) {
      activity.name = activity.sport_type;
      if (activity.weather && typeof activity.weather === "object") {
        const { fx_link: _link, ...weather } = activity.weather as Record<
          string,
          unknown
        >;
        activity.weather = weather;
      }
    }
    if (!principal.scopes.includes("health:read")) {
      delete activity.avg_hr;
      delete activity.max_hr;
      delete activity.calories_kcal;
    }
    return activity;
  };
  return [
    {
      name: "get_profile",
      description:
        "Read the connected Garmin display name and region. Does not return email or credentials.",
      scopes: ["profile:read"],
      schema: z.object({}).strict(),
      run: async (_input, principal) => {
        const row = await ownerConnection(env, principal.userId);
        return row
          ? {
              displayName: row.display_name,
              region: row.region,
              status: row.status,
            }
          : null;
      },
    },
    {
      name: "query_activities",
      description:
        "Query synchronized activity summaries by inclusive local dates, exact activity type, distance (km), duration (minutes), and maximum average pace (minutes/km, lower is faster). All filters are combined before cursor pagination. Defaults to the last 7 calendar days including today and 20 records; maximum 50 records per page. Results contain distances in metres and durations in seconds.",
      scopes: ["activities:read"],
      schema: activityQuery,
      run: async (input, principal) => {
        const query = input as z.infer<typeof activityQuery>;
        const dates = range({ start: query.startDate, end: query.endDate }, 7);
        const page = await activityPage(env, principal.userId, {
          ...query,
          ...dates,
          sport: query.activitiesType,
        });
        return {
          ...page,
          items: page.items.map((item) => activityProjection(item, principal)),
        };
      },
    },
    {
      name: "get_activity",
      description:
        "Read a synchronized activity with stored weather (Celsius, humidity %, wind km/h, direction, scale, conditions, observed_at and status). For ready weather, qweather_snapshot is the nearest hourly observation (observed_at is the provider time), qweather_hourly is a legacy forecast for the local start hour and qweather is historical weather for that hour. Legacy qweather_now records describe sync time only. No coordinates or unauthorized health fields.",
      scopes: ["activities:read"],
      schema: activityId,
      run: async (input, principal) =>
        activityProjection(
          await getActivity(env, principal.userId, String(input.id)),
          principal,
        ),
    },
    {
      name: "get_activity_splits",
      description:
        "Read FIT laps. Heart rate fields require health:read in addition to activities:read.",
      scopes: ["activities:read"],
      schema: activityId,
      run: async (input, principal) => {
        const details = await activityDetails(
          env,
          principal.userId,
          String(input.id),
          50,
        );
        return details.laps.map((lap) => {
          if (principal.scopes.includes("health:read")) return lap;
          const { avg_hr: _hr, ...safe } = lap;
          return safe;
        });
      },
    },
    {
      name: "get_activity_track",
      description:
        "Read a downsampled GPS LineString from the archived FIT, up to 2000 points.",
      scopes: ["activities:read", "location:read"],
      schema: activityId,
      run: async (input, principal) => {
        const details = await activityDetails(
          env,
          principal.userId,
          String(input.id),
        );
        return {
          type: "LineString",
          coordinates: details.track,
          originalSampleCount: details.sampleCount,
        };
      },
    },
    {
      name: "get_daily_health",
      description:
        "Read daily health: steps, resting_hr, distance_m; hrv (overnight average), hrv_weekly_avg (7-day average), hrv_baseline_low and hrv_baseline_high (personal balanced range), all in ms; stress (daily average), stress_min and stress_max and body_battery_min and body_battery_max, all on a 0–100 scale. Legacy body_battery is the daily maximum. Missing values and range bounds remain null. Sleep requires its separate tool and scope.",
      scopes: ["health:read"],
      schema: z.object({ date: dateSchema }).strict(),
      run: async (input, principal) =>
        healthProjection(
          await dateRows(
            env,
            principal.userId,
            "daily_health",
            String(input.date),
            String(input.date),
          ),
        ),
    },
    {
      name: "get_health_trends",
      description:
        "Read synchronized daily health trends over at most 366 calendar days, including hrv, hrv_weekly_avg and hrv_baseline_low and hrv_baseline_high in ms; stress (daily average), stress_min and stress_max and body_battery_min and body_battery_max on a 0–100 scale. HRV bounds are the personal balanced range; body_battery is the legacy daily maximum. Missing days/bounds remain null. Excludes sleep fields.",
      scopes: ["health:read"],
      schema: period,
      run: async (input, principal) => {
        const dates = range(input);
        return healthProjection(
          await dateRows(
            env,
            principal.userId,
            "daily_health",
            dates.start,
            dates.end,
          ),
        );
      },
    },
    {
      name: "get_sleep",
      description:
        "Read sleep duration in seconds and sleep score over a bounded date range.",
      scopes: ["sleep:read"],
      schema: period,
      run: async (input, principal) => {
        const dates = range(input);
        const data = await dateRows(
          env,
          principal.userId,
          "daily_health",
          dates.start,
          dates.end,
        );
        return {
          ...data,
          items: data.items.map((row) => ({
            date: row.local_date,
            sleep_seconds: row.sleep_seconds,
            sleep_score: row.sleep_score,
            fetched_at: row.fetched_at,
            source: row.source,
          })),
        };
      },
    },
    {
      name: "get_training_status",
      description:
        "Read device-supported VO2 max, readiness and training load. Each daily item includes training_load and training_load_optimal_low and training_load_optimal_high, Garmin's personal optimal range on the same load scale. latestVo2max, latestReadiness and latestTrainingLoad are {value,date} for each latest valid metric on or before end, possibly before start. VO2 max is in ml/kg/min. Daily measurements keep their actual dates. Missing metrics and range bounds remain null.",
      scopes: ["training:read"],
      schema: period,
      run: async (input, principal) => {
        const dates = range(input);
        return dateRows(
          env,
          principal.userId,
          "training_metrics",
          dates.start,
          dates.end,
        );
      },
    },
    {
      name: "get_running_statistics",
      description:
        "Aggregate synchronized running distance, time and activity count over a bounded date range.",
      scopes: ["activities:read"],
      schema: period,
      run: async (input, principal) => {
        const dates = range(input);
        const row = await ownerConnection(env, principal.userId);
        if (!row) return null;
        return env.DB.prepare(
          "SELECT count(*) AS activities,sum(a.distance_m) AS distance_m,sum(a.duration_s) AS duration_s FROM activities a JOIN provider_connections c ON c.id=a.connection_id WHERE c.user_id=? AND a.local_date>=? AND a.local_date<=? AND a.sport_type LIKE '%running%'",
        )
          .bind(principal.userId, dates.start, dates.end)
          .first();
      },
    },
    {
      name: "get_personal_records",
      description:
        "Read synchronized Garmin personal records. Unsupported records return an empty list.",
      scopes: ["activities:read"],
      schema: z.object({}).strict(),
      run: async (_input, principal) => {
        const row = await ownerConnection(env, principal.userId);
        if (!row) return [];
        return (
          await env.DB.prepare(
            "SELECT r.type,r.value,r.unit,r.recorded_at,r.fetched_at FROM personal_records r JOIN provider_connections c ON c.id=r.connection_id WHERE c.user_id=? AND r.connection_id=? LIMIT 200",
          )
            .bind(principal.userId, row.id)
            .all()
        ).results;
      },
    },
  ];
}
function healthProjection(data: Awaited<ReturnType<typeof dateRows>>) {
  return {
    ...data,
    items: data.items.map((row) => {
      const {
        sleep_seconds: _seconds,
        sleep_score: _score,
        availability: _availability,
        ...health
      } = row;
      return health;
    }),
  };
}
export async function mcpResponse(
  env: Env,
  request: Request,
): Promise<Response> {
  const applicationUrl = applicationOrigin(request.url);
  const origin = request.headers.get("Origin");
  const allowed = [
    applicationUrl,
    ...(env.MCP_ALLOWED_ORIGINS || "").split(",").filter(Boolean),
  ];
  if (origin && !allowed.includes(origin))
    return Response.json({ error: "invalid_origin" }, { status: 403 });
  const headers = new Headers({
    "Access-Control-Allow-Origin": origin || "*",
    "Access-Control-Expose-Headers": "WWW-Authenticate, MCP-Session-Id",
    "Cache-Control": "no-store",
  });
  if (request.method === "OPTIONS") {
    headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    headers.set(
      "Access-Control-Allow-Headers",
      "Authorization, Content-Type, MCP-Protocol-Version, MCP-Session-Id",
    );
    return new Response(null, { status: 204, headers });
  }
  let principal: McpPrincipal;
  try {
    principal = await verifyMcpToken(env, request);
  } catch {
    headers.set(
      "WWW-Authenticate",
      `Bearer resource_metadata="${applicationUrl}/.well-known/oauth-protected-resource/mcp"`,
    );
    return Response.json({ error: "invalid_token" }, { status: 401, headers });
  }
  const definitions = tools(env);
  const server = new Server(
    { name: "cf-garmin-mcp", version: "1.0.0-dev.0" },
    { capabilities: { tools: {} } },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const current = await verifyMcpToken(env, request);
    const availableActivityTypes = current.scopes.includes("activities:read")
      ? await activityTypes(env, current.userId)
      : [];
    return {
      tools: definitions
        .filter((tool) =>
          tool.scopes.every((scope) => current.scopes.includes(scope)),
        )
        .map((tool) => ({
          name: tool.name,
          description:
            tool.name === "query_activities"
              ? `${tool.description} Activity IDs are the original Garmin activityId strings, without a connection prefix. Currently available activitiesType values in this instance (all synchronized dates): ${JSON.stringify(availableActivityTypes)}.${availableActivityTypes.length ? " Use these exact values for activitiesType." : " No synchronized activity types are currently available."}`
              : tool.description,
          inputSchema: z.toJSONSchema(tool.schema) as { type: "object" },
          annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
          },
        })),
    };
  });
  server.setRequestHandler(CallToolRequestSchema, async (call) => {
    try {
      const current = await verifyMcpToken(env, request);
      const tool = definitions.find(
        (definition) => definition.name === call.params.name,
      );
      if (!tool) throw new ServiceError("UNKNOWN_TOOL", 404);
      requireScopes(current, tool.scopes);
      const result = tool.schema.safeParse(call.params.arguments || {});
      if (!result.success) throw new ServiceError("INVALID_TOOL_ARGUMENTS");
      const data = await tool.run(result.data, current);
      // Recheck after reading too, so an authorization revoked during a slow FIT
      // parse is not used to return a newly assembled response.
      await verifyMcpToken(env, request);
      await env.DB.prepare(
        "INSERT INTO client_access_log VALUES (?,?,?) ON CONFLICT(user_id,client_id) DO UPDATE SET last_accessed_at=excluded.last_accessed_at",
      )
        .bind(current.userId, current.clientId, new Date().toISOString())
        .run();
      const connection = await ownerConnection(env, current.userId);
      const output = {
        source: "garmin",
        units: {
          distance: "m",
          duration: "s",
          speed: "m/s",
          power: "W",
          heartRate: "bpm",
        },
        freshness: { lastSuccessfulSync: connection?.last_synced_at || null },
        data,
      };
      return {
        content: [{ type: "text" as const, text: JSON.stringify(output) }],
        structuredContent: output,
      };
    } catch (error) {
      return {
        isError: true,
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({ code: safeCode(error) }),
          },
        ],
      };
    }
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: 65_536,
  });
  await server.connect(transport);
  const response = await transport.handleRequest(request, {
    authInfo: {
      token: principal.tokenHash,
      clientId: principal.clientId,
      scopes: principal.scopes,
    },
  });
  response.headers.forEach((value, key) => headers.set(key, value));
  return new Response(response.body, { status: response.status, headers });
}
