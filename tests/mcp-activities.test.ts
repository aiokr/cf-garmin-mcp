import { beforeAll, describe, expect, it } from "vitest";
import { app } from "../apps/worker/src";
import { APP_TIMEZONE } from "../apps/worker/src/config";
import { dateInZone } from "../apps/worker/src/services/sync";
import {
  activityPage,
  activityTypes,
} from "../apps/worker/src/services/queries";
import { env, fixture, origin } from "./helpers";

let token = "";
let profileToken = "";
let connectionId = "";
const today = dateInZone(APP_TIMEZONE);
const offsetDate = (days: number) =>
  new Date(Date.parse(today) + days * 86_400_000).toISOString().slice(0, 10);
const dates = { startDate: "2025-01-01", endDate: "2025-01-01" };
type Page = {
  items: { id: string; name: string; sport_type: string }[];
  nextCursor: string | null;
};
type Result = {
  isError?: boolean;
  content: { text: string }[];
  structuredContent?: { data: Page };
};

async function rpc(
  method: string,
  params: Record<string, unknown>,
  key = token,
) {
  const response = await app.request(
    origin + "/mcp",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2025-11-25",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    },
    env,
  );
  expect(response.status).toBe(200);
  return response;
}
async function call(
  args: Record<string, unknown>,
  name = "query_activities",
  key = token,
) {
  return (
    await (
      await rpc("tools/call", { name, arguments: args }, key)
    ).json<{ result: Result }>()
  ).result;
}
async function page(args: Record<string, unknown>) {
  const result = await call(args);
  expect(result.isError).not.toBe(true);
  expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
  return result.structuredContent!.data;
}
async function expectError(
  args: Record<string, unknown>,
  code = "INVALID_TOOL_ARGUMENTS",
) {
  expect(await call(args)).toMatchObject({
    isError: true,
    content: [{ text: JSON.stringify({ code }) }],
  });
}

beforeAll(async () => {
  const owner = await fixture();
  connectionId = crypto.randomUUID();
  const otherConnectionId = crypto.randomUUID();
  await env.DB.batch(
    [connectionId, otherConnectionId].map((id, index) =>
      env.DB.prepare(
        "INSERT INTO provider_connections(id,user_id,region,auth_type,external_user_id,status) VALUES (?,?,'CN','credentials',?,?)",
      ).bind(id, owner.userId, id, index ? "revoked" : "connected"),
    ),
  );
  async function issueToken(scope: string) {
    const response = await app.request(
      origin + "/api/v1/mcp/pats",
      {
        method: "POST",
        headers: {
          Origin: origin,
          Cookie: owner.cookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: scope + " query test",
          scopes: [scope],
          expiresInDays: 30,
        }),
      },
      env,
    );
    expect(response.status).toBe(201);
    return (await response.json<{ data: { token: string } }>()).data.token;
  }
  token = await issueToken("activities:read");
  profileToken = await issueToken("profile:read");
  const insert = (
    id: string,
    date: string,
    sport: string,
    distance: number | null,
    duration: number | null,
    speed: number | null,
    connection = connectionId,
  ) =>
    env.DB.prepare(
      "INSERT INTO activities(id,connection_id,external_activity_id,sport_type,name,start_time_utc,local_date,distance_m,duration_s,avg_speed_mps,avg_hr,max_hr,calories_kcal,synced_at,source_hash) VALUES (?,?,?,?,?,?,?,?,?,?,120,160,300,?,'private-hash')",
    ).bind(
      id,
      connection,
      id,
      sport,
      "Private activity name",
      date + "T00:00:00Z",
      date,
      distance,
      duration,
      speed,
      date + "T01:00:00Z",
    );
  await env.DB.batch([
    ...Array.from({ length: 55 }, (_, i) =>
      insert(
        `recent-${String(i).padStart(2, "0")}`,
        today,
        "running",
        5000,
        1500,
        10 / 3,
      ),
    ),
    insert("week-boundary", offsetDate(-6), "running", 5000, 1500, 10 / 3),
    insert("outside-week", offsetDate(-7), "running", 5000, 1500, 10 / 3),
    insert("future", offsetDate(1), "running", 5000, 1500, 10 / 3),
    insert("a", dates.startDate, "running", 5000, 1200, 25 / 6),
    insert("b", dates.startDate, "running", 7500, 2250, 10 / 3),
    insert("c", dates.startDate, "running", 10000, 3600, 25 / 9),
    insert("d", dates.startDate, "cycling", 7500, 2250, 10 / 3),
    insert("e", dates.startDate, "running", null, null, null),
    insert("f", dates.startDate, "running", 0, 0, 0),
    insert("g", dates.startDate, "running", 7500, 2250, -1),
    insert("h", dates.startDate, "running", 7500, 2250, null),
    insert("before", "2024-12-31", "trail_running", 7500, 2250, 10 / 3),
    insert("after", "2025-01-02", "running", 7500, 2250, 10 / 3),
    insert(
      "historical",
      "2024-12-30",
      "historical-only-type",
      7500,
      2250,
      10 / 3,
      otherConnectionId,
    ),
  ]);
});

describe.sequential("query_activities MCP contract", () => {
  it("advertises the renamed tool, defaults, units and actual activity types across all dates", async () => {
    const result = await (
      await rpc("tools/list", {})
    ).json<{
      result: {
        tools: {
          name: string;
          description: string;
          inputSchema: { properties: Record<string, Record<string, unknown>> };
        }[];
      };
    }>();
    expect(result.result.tools.map((tool) => tool.name)).not.toContain(
      "get_activities",
    );
    const tool = result.result.tools.find(
      (tool) => tool.name === "query_activities",
    )!;
    expect(tool.description).toContain(
      '["cycling","historical-only-type","running","trail_running"]',
    );
    expect(await activityTypes(env, "another-owner")).toEqual([]);
    expect((await activityPage(env, "another-owner", {})).items).toEqual([]);
    expect(Object.keys(tool.inputSchema.properties).sort()).toEqual(
      [
        "startDate",
        "endDate",
        "activitiesType",
        "minDistanceKm",
        "maxDistanceKm",
        "minDurationMinutes",
        "maxDurationMinutes",
        "maxAveragePace",
        "limit",
        "cursor",
      ].sort(),
    );
    expect(tool.inputSchema.properties.limit).toMatchObject({
      default: 20,
      maximum: 50,
    });
    expect(tool.inputSchema.properties.maxAveragePace.description).toContain(
      "minutes per kilometre",
    );
    const profile = await (
      await rpc("tools/list", {}, profileToken)
    ).json<{ result: { tools: { name: string }[] } }>();
    expect(profile.result.tools.map((tool) => tool.name)).not.toContain(
      "query_activities",
    );
    expect(await call({}, "get_activities")).toMatchObject({
      isError: true,
      content: [{ text: '{"code":"UNKNOWN_TOOL"}' }],
    });
    expect(await call({}, "query_activities", profileToken)).toMatchObject({
      isError: true,
      content: [{ text: '{"code":"INSUFFICIENT_SCOPE"}' }],
    });
  });

  it("defaults to 20 records and the last 7 inclusive local dates, with a maximum page size of 50", async () => {
    expect((await page({})).items).toHaveLength(20);
    const first = await page({ limit: 50 });
    expect(first.items).toHaveLength(50);
    const second = await page({ limit: 50, cursor: first.nextCursor });
    const ids = [...first.items, ...second.items].map((item) => item.id);
    expect(ids).toHaveLength(56);
    expect(new Set(ids).size).toBe(56);
    expect(ids).toContain("week-boundary");
    expect(ids).not.toContain("outside-week");
    expect(ids).not.toContain("future");
    expect(second.nextCursor).toBeNull();
    expect(
      (await page({ startDate: offsetDate(-7), limit: 50 })).nextCursor,
    ).not.toBeNull();
    expect(
      (await page({ endDate: offsetDate(-6) })).items.map((item) => item.id),
    ).toEqual(["week-boundary"]);
  });

  it.each([
    [{ activitiesType: "cycling" }, ["d"]],
    [{ minDistanceKm: 7.5 }, ["b", "c", "d", "g", "h"]],
    [{ maxDistanceKm: 5 }, ["a", "f"]],
    [{ minDurationMinutes: 37.5 }, ["b", "c", "d", "g", "h"]],
    [{ maxDurationMinutes: 20 }, ["a", "f"]],
    [{ maxAveragePace: 5 }, ["a", "b", "d"]],
    [{ maxDistanceKm: 0 }, ["f"]],
    [{ maxDurationMinutes: 0 }, ["f"]],
    [{ activitiesType: "unknown" }, []],
  ])(
    "applies inclusive numeric/type filters and excludes missing metrics: %j",
    async (filter, expected) => {
      const result = await page({ ...dates, ...filter });
      expect(result.items.map((item) => item.id).sort()).toEqual(expected);
    },
  );

  it("combines all filters before pagination, preserves ties and rejects cursors for changed filters", async () => {
    const args = {
      ...dates,
      activitiesType: "running",
      minDistanceKm: 5,
      maxDistanceKm: 7.5,
      minDurationMinutes: 20,
      maxDurationMinutes: 37.5,
      maxAveragePace: 5,
      limit: 1,
    };
    const first = await page(args);
    expect(first.items.map((item) => item.id)).toEqual(["b"]);
    const second = await page({ ...args, cursor: first.nextCursor });
    expect(second.items.map((item) => item.id)).toEqual(["a"]);
    expect(second.nextCursor).toBeNull();
    for (const change of [
      { startDate: "2024-12-31" },
      { endDate: "2025-01-02" },
      { activitiesType: "cycling" },
      { minDistanceKm: 4 },
      { maxDistanceKm: 8 },
      { minDurationMinutes: 19 },
      { maxDurationMinutes: 38 },
      { maxAveragePace: 6 },
    ])
      await expectError(
        { ...args, ...change, cursor: first.nextCursor },
        "INVALID_CURSOR",
      );
    for (const item of first.items) {
      expect(item.name).toBe(item.sport_type);
      for (const key of ["avg_hr", "max_hr", "calories_kcal", "source_hash"])
        expect(item).not.toHaveProperty(key);
    }
  });

  it("rejects invalid limits, dates, numeric ranges and legacy argument names", async () => {
    for (const invalid of [
      { limit: 51 },
      { limit: 0 },
      { limit: 1.5 },
      { limit: "20" },
      { startDate: "2025-02-30" },
      { minDistanceKm: -1 },
      { maxDistanceKm: -1 },
      { minDurationMinutes: -1 },
      { maxDurationMinutes: -1 },
      { maxAveragePace: 0 },
      { maxAveragePace: -1 },
      { maxAveragePace: "5:00" },
      { minDistanceKm: 10, maxDistanceKm: 5 },
      { minDurationMinutes: 60, maxDurationMinutes: 30 },
      { activitiesType: "" },
      { start: "2025-01-01" },
      { end: "2025-01-01" },
      { sport: "running" },
    ])
      await expectError(invalid);
    await expectError(
      { startDate: "2025-01-02", endDate: "2025-01-01" },
      "INVALID_DATE_RANGE",
    );
    await expectError(
      { startDate: "2024-01-01", endDate: "2025-01-01" },
      "INVALID_DATE_RANGE",
    );
  });

  it("reports no available types when the instance has no activities", async () => {
    await env.DB.prepare("DELETE FROM activities").run();
    const list = await (
      await rpc("tools/list", {})
    ).json<{ result: { tools: { name: string; description: string }[] } }>();
    const description = list.result.tools.find(
      (tool) => tool.name === "query_activities",
    )!.description;
    expect(description).toContain("(all synchronized dates): []");
    expect(description).toContain(
      "No synchronized activity types are currently available.",
    );
    expect((await page({})).items).toEqual([]);
  });
});
