import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { introspectWorkflowInstance } from "cloudflare:test";
import { app } from "../apps/worker/src";
import { APP_TIMEZONE } from "../apps/worker/src/config";
import type { Connection } from "../apps/worker/src/durable-objects/garmin-auth";
import {
  credentialFingerprint,
  seal,
  sha256,
} from "../apps/worker/src/lib/crypto";
import { mapActivity } from "../apps/worker/src/providers/garmin/mapper";
import {
  activityDetails,
  activityPage,
  activityTypes,
  getActivity,
  getActivityFile,
} from "../apps/worker/src/services/queries";
import { repairArchives } from "../apps/worker/src/services/storage";
import {
  archiveActivity,
  startSync,
  syncActivityPage,
} from "../apps/worker/src/services/sync";
import { syntheticFit } from "./fit-fixture";
import { env, fixture, origin } from "./helpers";

let userId = "";
let cookie = "";
let oldConnectionId = "";
let connection: Connection;
let fileHash = "";
let legacyKey = "";
const raw = {
  activityId: 123,
  activityName: "Original run",
  activityType: { typeKey: "running" },
  startTimeGMT: "2026-11-26 00:00:00",
  startTimeLocal: "2026-11-26 08:00:00",
  distance: 5000,
  duration: 1500,
  averageSpeed: 10 / 3,
};

beforeAll(async () => {
  ({ userId, cookie } = await fixture());
  oldConnectionId = crypto.randomUUID();
  const connectionId = crypto.randomUUID();
  const encrypted = await seal(
    env,
    { userId, connectionId, region: "CN" },
    { accessToken: "synthetic-token", expiresAt: Date.now() + 3600_000 },
  );
  for (const id of [oldConnectionId, connectionId]) {
    await env.DB.prepare(
      "INSERT INTO provider_connections(id,user_id,region,auth_type,external_user_id,status,encrypted_tokens,credential_fingerprint) VALUES (?,?,'CN','personal_api','42',?,?,?)",
    )
      .bind(
        id,
        userId,
        id === connectionId ? "connected" : "revoked",
        id === connectionId ? encrypted : null,
        await credentialFingerprint(env),
      )
      .run();
  }
  connection = (await env.DB.prepare(
    "SELECT * FROM provider_connections WHERE id=?",
  )
    .bind(connectionId)
    .first<Connection>())!;
  const bytes = syntheticFit();
  fileHash = await sha256(bytes);
  legacyKey = `health/${userId}/${oldConnectionId}/activities/123/${fileHash}.fit`;
  async function insert(
    connectionId: string,
    externalId: number,
    name: string,
    syncedAt: string,
    status?: "ready" | "pending",
    archiveConnectionId = connectionId,
  ) {
    const activity = mapActivity(
      {
        ...raw,
        activityId: externalId,
        activityName: name,
        activityType: { typeKey: externalId === 456 ? "cycling" : "running" },
      },
      APP_TIMEZONE,
    )!;
    const id = String(externalId);
    const fields = Object.keys(activity);
    await env.DB.prepare(
      `INSERT INTO activities(id,connection_id,${fields.join(",")},synced_at,source_hash) VALUES (${Array(
        fields.length + 4,
      )
        .fill("?")
        .join(",")})`,
    )
      .bind(
        id,
        connectionId,
        ...Object.values(activity),
        syncedAt,
        await sha256(JSON.stringify(activity)),
      )
      .run();
    if (!status) return;
    const key = `health/${userId}/${archiveConnectionId}/activities/${externalId}/${fileHash}.fit`;
    if (status === "ready")
      await env.FIT_BUCKET.put(key, bytes, {
        customMetadata: { sha256: fileHash },
      });
    await env.DB.prepare(
      "INSERT INTO activity_files(id,activity_id,status,r2_key,sha256,size_bytes) VALUES (?,?,?,?,?,?)",
    )
      .bind(
        `${id}_fit`,
        id,
        status,
        status === "ready" ? key : null,
        status === "ready" ? fileHash : null,
        status === "ready" ? bytes.length : null,
      )
      .run();
  }
  await insert(
    connectionId,
    123,
    raw.activityName,
    "2026-11-27T01:00:00Z",
    "ready",
    oldConnectionId,
  );
  await insert(
    oldConnectionId,
    456,
    "Historical ride",
    "2026-11-26T01:00:00Z",
    "ready",
  );
  await insert(
    connectionId,
    789,
    "Latest summary",
    "2026-11-27T01:00:00Z",
    "pending",
  );
});
afterEach(() => vi.restoreAllMocks());

describe.sequential(
  "stable Garmin activity IDs with the consolidated schema",
  () => {
    it("stores original Garmin activityIds and enforces the matching external ID constraint", async () => {
      const rows = await env.DB.prepare(
        "SELECT id,external_activity_id,name,connection_id FROM activities ORDER BY id",
      ).all();
      expect(rows.results).toEqual([
        {
          id: "123",
          external_activity_id: "123",
          name: raw.activityName,
          connection_id: connection.id,
        },
        {
          id: "456",
          external_activity_id: "456",
          name: "Historical ride",
          connection_id: oldConnectionId,
        },
        {
          id: "789",
          external_activity_id: "789",
          name: "Latest summary",
          connection_id: connection.id,
        },
      ]);
      expect(
        (await env.DB.prepare("PRAGMA foreign_key_check").all()).results,
      ).toEqual([]);
      await expect(
        env.DB.prepare(
          "UPDATE activities SET id='connection_123' WHERE id='123'",
        ).run(),
      ).rejects.toThrow();
    });

    it("reads ready archives from legacy R2 paths and retains pending archive status", async () => {
      expect(
        await env.DB.prepare(
          "SELECT id,activity_id,status,r2_key FROM activity_files WHERE activity_id='123'",
        ).first(),
      ).toEqual({
        id: "123_fit",
        activity_id: "123",
        status: "ready",
        r2_key: legacyKey,
      });
      expect(
        await env.DB.prepare(
          "SELECT id,activity_id,status,r2_key,sha256,size_bytes FROM activity_files WHERE activity_id='789'",
        ).first(),
      ).toEqual({
        id: "789_fit",
        activity_id: "789",
        status: "pending",
        r2_key: null,
        sha256: null,
        size_bytes: null,
      });
      expect((await activityDetails(env, userId, "123")).sampleCount).toBe(3);
      expect(
        (await getActivityFile(env, userId, "123", "123_fit")).file.r2_key,
      ).toBe(legacyKey);
      expect((await activityDetails(env, userId, "456")).sampleCount).toBe(3);
    });

    it("queries activity IDs and types across connection history through both REST and MCP", async () => {
      const first = await activityPage(env, userId, { limit: 1 });
      expect(first.items.map((item) => item.id)).toEqual(["789"]);
      const rest = await activityPage(env, userId, {
        limit: 50,
        cursor: first.nextCursor!,
      });
      expect(rest.items.map((item) => item.id)).toEqual(["456", "123"]);
      expect(await activityTypes(env, userId)).toEqual(["cycling", "running"]);
      expect(await activityTypes(env, "another-owner")).toEqual([]);
      await expect(
        getActivity(env, "another-owner", "123"),
      ).rejects.toMatchObject({ code: "ACTIVITY_NOT_FOUND" });
      await expect(
        getActivity(env, userId, `${oldConnectionId}_123`),
      ).rejects.toMatchObject({ code: "ACTIVITY_NOT_FOUND" });
      const detail = await app.request(
        `${origin}/api/v1/activities/456`,
        { headers: { Cookie: cookie } },
        env,
      );
      expect(detail.status).toBe(200);
      expect(await detail.json()).toMatchObject({
        data: { id: "456", external_activity_id: "456" },
      });
      const created = await app.request(
        origin + "/api/v1/mcp/pats",
        {
          method: "POST",
          headers: {
            Cookie: cookie,
            Origin: origin,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            name: "Activity ID test",
            scopes: ["activities:read"],
            expiresInDays: 30,
          }),
        },
        env,
      );
      expect(created.status).toBe(201);
      const token = (await created.json<{ data: { token: string } }>()).data
        .token;
      for (const [name, args, expected] of [
        ["get_activity", { id: "456" }, { id: "456" }],
        [
          "get_running_statistics",
          { start: "2026-11-26", end: "2026-11-26" },
          { activities: 2, distance_m: 10000, duration_s: 3000 },
        ],
      ] as const) {
        const response = await app.request(
          origin + "/mcp",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
              Accept: "application/json, text/event-stream",
              "MCP-Protocol-Version": "2025-11-25",
            },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "tools/call",
              params: { name, arguments: args },
            }),
          },
          env,
        );
        expect(response.status).toBe(200);
        const result = await response.json<{
          result: { isError?: boolean; structuredContent: { data: unknown } };
        }>();
        expect(result.result.isError).not.toBe(true);
        expect(result.result.structuredContent.data).toMatchObject(expected);
      }
    });

    it("upserts the same activity through a recreated connection without changing its ID or duplicating its file", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
        Response.json([
          {
            ...raw,
            activityId: 456,
            activityName: "Updated ride",
            activityType: { typeKey: "cycling" },
          },
        ]),
      );
      await syncActivityPage(
        env,
        connection,
        "2026-11-26",
        "2026-11-26",
        0,
        true,
      );
      await syncActivityPage(
        env,
        connection,
        "2026-11-26",
        "2026-11-26",
        0,
        true,
      );
      expect(
        await env.DB.prepare("SELECT count(*) n FROM activities").first(),
      ).toEqual({ n: 3 });
      expect(await getActivity(env, userId, "456")).toMatchObject({
        id: "456",
        name: "Updated ride",
        connection_id: connection.id,
      });
      expect(
        (
          await env.DB.prepare(
            "SELECT id,activity_id,status FROM activity_files WHERE activity_id='456'",
          ).all()
        ).results,
      ).toEqual([{ id: "456_fit", activity_id: "456", status: "pending" }]);
    });

    it("archives historical activities with the current connection and a connection-independent R2 key", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        expect(new URL(String(input)).pathname).toContain("123");
        return new Response(syntheticFit());
      });
      await env.DB.prepare(
        "UPDATE activities SET connection_id=? WHERE id='123'",
      )
        .bind(oldConnectionId)
        .run();
      await archiveActivity(env, connection, "123");
      const file = await getActivityFile(env, userId, "123");
      expect(file.file.r2_key).toBe(
        `health/${userId}/activities/123/${fileHash}.fit`,
      );
      expect(await env.FIT_BUCKET.head(legacyKey)).not.toBeNull();
    });

    it("repairs legacy and new R2 paths after reconnecting", async () => {
      const key = `health/${userId}/activities/789/${fileHash}.fit`;
      const source = await env.DB.prepare(
        "SELECT source_hash FROM activities WHERE id='789'",
      ).first<{ source_hash: string }>();
      await env.FIT_BUCKET.put(key, syntheticFit(), {
        customMetadata: { sha256: fileHash, sourceHash: source!.source_hash },
      });
      await env.DB.prepare(
        "UPDATE activity_files SET status='pending',r2_key=NULL WHERE activity_id IN ('123','789')",
      ).run();
      await env.DB.prepare(
        "DELETE FROM maintenance_state WHERE key='archive-cursors'",
      ).run();
      const repaired = await repairArchives(env);
      expect(repaired.recovered).toBeGreaterThanOrEqual(2);
      expect((await activityDetails(env, userId, "123")).sampleCount).toBe(3);
      expect((await activityDetails(env, userId, "789")).sampleCount).toBe(3);
    });

    it("retries pending files from old connections through the current connection's file Workflow", async () => {
      await env.DB.prepare(
        "UPDATE activity_files SET status='pending',r2_key=NULL WHERE activity_id='123'",
      ).run();
      vi.spyOn(globalThis, "fetch").mockImplementation(
        async () => new Response(syntheticFit()),
      );
      const run = await startSync(
        env,
        connection,
        "files",
        "2026-11-26",
        "2026-11-26",
      );
      const instance = await introspectWorkflowInstance(
        env.SYNC_WORKFLOW,
        run.id,
      );
      try {
        await instance.waitForStatus("complete");
        expect(await instance.getOutput()).toMatchObject({
          status: "succeeded",
        });
        expect((await getActivityFile(env, userId, "123")).file.r2_key).toBe(
          `health/${userId}/activities/123/${fileHash}.fit`,
        );
      } finally {
        await instance.dispose();
      }
    });
  },
);
