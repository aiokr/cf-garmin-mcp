import { beforeAll, describe, expect, it } from "vitest";
import { app } from "../apps/worker/src";
import { env, fixture, origin } from "./helpers";

let cookie = "";
let healthToken = "";
let trainingToken = "";
let sleepToken = "";
const healthRanges = {
  hrv: 55,
  hrv_weekly_avg: 52,
  hrv_baseline_low: 45,
  hrv_baseline_high: 70,
  stress: 28,
  stress_min: 0,
  stress_max: 91,
  body_battery: 88,
  body_battery_min: 0,
  body_battery_max: 88,
};
const trainingRange = {
  training_load: 120,
  training_load_optimal_low: 80,
  training_load_optimal_high: 180,
};
const missingHealthRanges = {
  hrv_weekly_avg: null,
  hrv_baseline_low: null,
  hrv_baseline_high: null,
  stress_min: null,
  stress_max: null,
  body_battery_min: null,
  body_battery_max: null,
};

async function token(scope: string) {
  const response = await app.request(
    origin + "/api/v1/mcp/pats",
    {
      method: "POST",
      headers: {
        Origin: origin,
        Cookie: cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: scope + " range test",
        scopes: [scope],
        expiresInDays: 30,
      }),
    },
    env,
  );
  expect(response.status).toBe(201);
  return (await response.json<{ data: { token: string } }>()).data.token;
}

async function rpc(
  key: string,
  method: string,
  params: Record<string, unknown>,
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

async function call(key: string, name: string, args: Record<string, unknown>) {
  const response = await rpc(key, "tools/call", { name, arguments: args });
  const payload = await response.json<{
    result: {
      isError?: boolean;
      content: { type: string; text: string }[];
      structuredContent: {
        data: {
          items: Record<string, unknown>[];
          latestVo2max?: { value: number; date: string } | null;
        };
      };
    };
  }>();
  expect(payload.result.isError).not.toBe(true);
  expect(payload.result.content[0].type).toBe("text");
  expect(JSON.parse(payload.result.content[0].text)).toEqual(
    payload.result.structuredContent,
  );
  return payload.result.structuredContent.data;
}

beforeAll(async () => {
  const owner = await fixture();
  cookie = owner.cookie;
  const connectionId = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO provider_connections(id,user_id,region,auth_type,external_user_id,status) VALUES (?,?,'CN','credentials','range-test','connected')",
  )
    .bind(connectionId, owner.userId)
    .run();
  const fields = Object.keys(healthRanges);
  await env.DB.prepare(
    `INSERT INTO daily_health(connection_id,local_date,${fields.join(",")},sleep_seconds,sleep_score,fetched_at,availability) VALUES (${Array(
      fields.length + 6,
    )
      .fill("?")
      .join(",")})`,
  )
    .bind(
      connectionId,
      "2026-11-27",
      ...Object.values(healthRanges),
      27000,
      90,
      "2026-11-28T01:00:00Z",
      "{}",
    )
    .run();
  await env.DB.prepare(
    "INSERT INTO daily_health(connection_id,local_date,hrv,stress,body_battery,fetched_at,availability) VALUES (?, '2026-11-28',54,25,80,'2026-11-28T01:00:00Z','{}')",
  )
    .bind(connectionId)
    .run();
  await env.DB.prepare(
    "INSERT INTO training_metrics(connection_id,local_date,vo2max,training_load,training_load_optimal_low,training_load_optimal_high,fetched_at,availability) VALUES (?,'2026-11-27',53.2,120,80,180,'2026-11-28T01:00:00Z','{}')",
  )
    .bind(connectionId)
    .run();
  await env.DB.prepare(
    "INSERT INTO training_metrics(connection_id,local_date,training_load,fetched_at,availability) VALUES (?,'2026-11-28',110,'2026-11-28T01:00:00Z','{}')",
  )
    .bind(connectionId)
    .run();
  healthToken = await token("health:read");
  trainingToken = await token("training:read");
  sleepToken = await token("sleep:read");
});

describe("health and training range values through MCP tools/call", () => {
  it("advertises range fields and latest VO2 max in scoped tool descriptions", async () => {
    const health = await (
      await rpc(healthToken, "tools/list", {})
    ).json<{ result: { tools: { name: string; description: string }[] } }>();
    for (const name of ["get_daily_health", "get_health_trends"]) {
      const tool = health.result.tools.find((item) => item.name === name)!;
      for (const field of [
        "hrv_weekly_avg",
        "hrv_baseline_low",
        "hrv_baseline_high",
        "stress_min",
        "stress_max",
        "body_battery_min",
        "body_battery_max",
      ])
        expect(tool.description).toContain(field);
    }
    expect(health.result.tools.map((item) => item.name)).not.toContain(
      "get_training_status",
    );
    const training = await (
      await rpc(trainingToken, "tools/list", {})
    ).json<{ result: { tools: { name: string; description: string }[] } }>();
    expect(
      training.result.tools.find((item) => item.name === "get_training_status")
        ?.description,
    ).toContain("training_load_optimal_low and training_load_optimal_high");
  });

  it("returns daily stress/battery bounds and all HRV values in both MCP representations", async () => {
    const daily = await call(healthToken, "get_daily_health", {
      date: "2026-11-27",
    });
    expect(daily.items).toHaveLength(1);
    expect(daily.items[0]).toMatchObject(healthRanges);
    for (const field of ["sleep_seconds", "sleep_score", "availability"])
      expect(daily.items[0]).not.toHaveProperty(field);
    const trends = await call(healthToken, "get_health_trends", {
      start: "2026-11-27",
      end: "2026-11-29",
    });
    expect(trends.items[0]).toMatchObject(healthRanges);
    expect(trends.items[1]).toMatchObject(missingHealthRanges);
    expect(trends.items[2]).toMatchObject({
      ...missingHealthRanges,
      missing: true,
    });
    for (const row of trends.items) {
      expect(row).not.toHaveProperty("sleep_seconds");
      expect(row).not.toHaveProperty("sleep_score");
    }
  });

  it("returns load optimal bounds, null legacy/missing bounds, and the latest historical VO2 max", async () => {
    const training = await call(trainingToken, "get_training_status", {
      start: "2026-11-27",
      end: "2026-11-29",
    });
    expect(training.items[0]).toMatchObject(trainingRange);
    expect(training.items[1]).toMatchObject({
      training_load: 110,
      training_load_optimal_low: null,
      training_load_optimal_high: null,
    });
    expect(training.items[2]).toMatchObject({
      missing: true,
      training_load: null,
      training_load_optimal_low: null,
      training_load_optimal_high: null,
    });
    const restDay = await call(trainingToken, "get_training_status", {
      start: "2026-11-29",
      end: "2026-11-29",
    });
    expect(restDay.latestVo2max).toEqual({ value: 53.2, date: "2026-11-27" });
    expect(restDay.items[0].vo2max).toBeNull();
    const before = await call(trainingToken, "get_training_status", {
      start: "2026-11-26",
      end: "2026-11-26",
    });
    expect(before.latestVo2max).toBeNull();
  });

  it("keeps sleep-only results free of health/training ranges and enforces cross-scope access", async () => {
    const sleep = await call(sleepToken, "get_sleep", {
      start: "2026-11-27",
      end: "2026-11-27",
    });
    expect(sleep.items[0]).toEqual({
      date: "2026-11-27",
      sleep_seconds: 27000,
      sleep_score: 90,
      fetched_at: "2026-11-28T01:00:00Z",
      source: "garmin",
    });
    for (const [key, name, args] of [
      [
        healthToken,
        "get_training_status",
        { start: "2026-11-27", end: "2026-11-27" },
      ],
      [trainingToken, "get_daily_health", { date: "2026-11-27" }],
      [
        sleepToken,
        "get_health_trends",
        { start: "2026-11-27", end: "2026-11-27" },
      ],
    ] as const) {
      expect(
        await (await rpc(key, "tools/call", { name, arguments: args })).json(),
      ).toMatchObject({
        result: {
          isError: true,
          content: [{ text: JSON.stringify({ code: "INSUFFICIENT_SCOPE" }) }],
        },
      });
    }
  });
});
