import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  introspectWorkflow,
  introspectWorkflowInstance,
} from "cloudflare:test";
import { zipSync } from "fflate";
import { pruneSyncHistory } from "../apps/worker/src/services/sync-history";
import { repairArchives } from "../apps/worker/src/services/storage";
import { env, fixture } from "./helpers";
import { syntheticFit } from "./fit-fixture";
import {
  seal,
  credentialFingerprint,
  sha256,
} from "../apps/worker/src/lib/crypto";
import {
  syncActivityPage,
  activityWindows,
  syncHealthDay,
  syncTrainingDay,
  archiveActivity,
  startSync,
} from "../apps/worker/src/services/sync";
import { parseFit, extractFit } from "../apps/worker/src/services/fit";
import {
  getActivity,
  activityDetails,
  activityPage,
  dateRows,
  dashboard,
} from "../apps/worker/src/services/queries";
import type { Connection } from "../apps/worker/src/durable-objects/garmin-auth";
let connection: Connection;
let activityId = "";
const activity = {
  activityId: 123,
  activityName: "Synthetic run",
  activityType: { typeKey: "running" },
  startTimeGMT: "2026-11-26 00:00:00",
  startTimeLocal: "2026-11-26 08:00:00",
  distance: 1000,
  duration: 300,
  averageSpeed: 3.33,
  averageHR: 121,
};
const json = (value: unknown) =>
  new Response(JSON.stringify(value), {
    headers: { "Content-Type": "application/json" },
  });
beforeAll(async () => {
  const { userId } = await fixture();
  const id = crypto.randomUUID();
  activityId = "123";
  const encrypted = await seal(
    env,
    { userId, connectionId: id, region: "CN" },
    { accessToken: "synthetic-token", expiresAt: Date.now() + 3600_000 },
  );
  await env.DB.prepare(
    "INSERT INTO provider_connections(id,user_id,region,auth_type,external_user_id,display_name,status,encrypted_tokens,credential_fingerprint) VALUES (?,?,?,?,?,?,?,?,?)",
  )
    .bind(
      id,
      userId,
      "CN",
      "personal_api",
      "42",
      "synthetic-owner",
      "connected",
      encrypted,
      await credentialFingerprint(env),
    )
    .run();
  connection = (await env.DB.prepare(
    "SELECT * FROM provider_connections WHERE id=?",
  )
    .bind(id)
    .first<Connection>())!;
  await env.DB.prepare("INSERT INTO owner_settings VALUES (?,90,365,0,0)")
    .bind(userId)
    .run();
});
afterEach(() => vi.restoreAllMocks());

describe.sequential(
  "persistent history, files and recoverable Workflows",
  () => {
    it("shows the latest valid VO2 max on rest days and outside the chart window without filling daily metrics", async () => {
      const insert = (
        date: string,
        vo2max: number | null,
        readiness: number | null = null,
      ) =>
        env.DB.prepare(
          "INSERT INTO training_metrics(connection_id,local_date,vo2max,readiness,fetched_at,availability) VALUES (?,?,?,?,?,?)",
        )
          .bind(
            connection.id,
            date,
            vo2max,
            readiness,
            date + "T12:00:00Z",
            "{}",
          )
          .run();
      try {
        await insert("2026-05-01", 48.2);
        await insert("2026-05-02", 49.6);
        await insert("2026-06-13", -1);
        await insert("2026-06-14", 0);
        await insert("2026-06-15", null, 72);
        await insert("2026-06-16", 55);
        const trends = await dateRows(
          env,
          connection.user_id,
          "training_metrics",
          "2026-06-13",
          "2026-06-15",
        );
        expect(trends.latestVo2max).toEqual({
          value: 49.6,
          date: "2026-05-02",
        });
        expect(trends.items.at(-1)).toMatchObject({
          vo2max: null,
          readiness: 72,
        });
        const overview = await dashboard(env, connection.user_id, "2026-06-15");
        expect(overview.latestVo2max).toEqual(trends.latestVo2max);
        expect(overview.training).toMatchObject({
          vo2max: null,
          readiness: 72,
        });
        const noDayRecord = await dashboard(
          env,
          connection.user_id,
          "2026-06-12",
        );
        expect(noDayRecord.training).toBeNull();
        expect(noDayRecord.latestVo2max).toEqual(trends.latestVo2max);
        expect(
          (await dashboard(env, connection.user_id, "2026-05-01")).latestVo2max,
        ).toEqual({ value: 48.2, date: "2026-05-01" });
        expect(
          (await dashboard(env, connection.user_id, "2026-04-30")).latestVo2max,
        ).toBeNull();
        expect(
          (await dashboard(env, "another-owner", "2026-06-15")).latestVo2max,
        ).toBeNull();
      } finally {
        await env.DB.prepare(
          "DELETE FROM training_metrics WHERE connection_id=? AND local_date BETWEEN '2026-05-01' AND '2026-06-16'",
        )
          .bind(connection.id)
          .run();
      }
    });
    it("rejects unsupported Personal API training without starting a Workflow", async () => {
      await expect(
        startSync(env, connection, "training", "2026-11-25", "2026-11-25"),
      ).rejects.toMatchObject({
        code: "PROVIDER_OPERATION_UNSUPPORTED",
        status: 422,
      });
    });
    it("upserts repeated and edited activities without duplicates or cross-owner reads", async () => {
      let distance = 1000;
      vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
        json([{ ...activity, distance }]),
      );
      await syncActivityPage(
        env,
        connection,
        "2026-11-20",
        "2026-11-26",
        0,
        true,
      );
      distance = 1200;
      await syncActivityPage(
        env,
        connection,
        "2026-11-20",
        "2026-11-26",
        0,
        true,
      );
      expect(
        (
          await env.DB.prepare("SELECT count(*) n FROM activities").first<{
            n: number;
          }>()
        )?.n,
      ).toBe(1);
      expect(
        (await getActivity(env, connection.user_id, activityId)).distance_m,
      ).toBe(1200);
      await expect(
        getActivity(env, "another-owner", activityId),
      ).rejects.toMatchObject({ code: "ACTIVITY_NOT_FOUND" });
      const page = await activityPage(env, connection.user_id, { limit: 1 });
      expect(page.items).toHaveLength(1);
      expect(page.nextCursor).toBeNull();
    });
    it("validates FIT CRC, ZIP extraction, units, laps and bounded track output inside Workers", async () => {
      const bytes = syntheticFit();
      const details = await parseFit(bytes);
      expect(details.samples).toHaveLength(3);
      expect(details.samples[0]?.speed_mps).toBe(3);
      expect(details.samples[0]?.hr_bpm).toBe(120);
      expect(details.laps[0]?.distance_m).toBe(200);
      expect(details.laps[0]?.duration_s).toBe(20);
      expect(details.track[0]?.[0]).toBeCloseTo(120, 5);
      expect(
        extractFit(new Uint8Array(zipSync({ "synthetic.fit": bytes }))),
      ).toEqual(bytes);
      const oversized = new Uint8Array(
        zipSync({ "oversize.fit": new Uint8Array(1024).fill(65) }),
      );
      expect(() => extractFit(oversized, 256)).toThrow("FIT_ARCHIVE_LIMIT");
      const corrupt = new Uint8Array(bytes);
      corrupt[corrupt.length - 1] = corrupt.at(-1)! ^ 1;
      await expect(parseFit(corrupt)).rejects.toMatchObject({
        code: "FIT_INTEGRITY_FAILED",
      });
      expect((await parseFit(bytes, 1)).samples.length).toBeLessThanOrEqual(1);
    });
    it("never marks a failed R2 write ready and idempotently repairs the file on retry", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(
        async () => new Response(syntheticFit()),
      );
      const failed = {
        ...env,
        FIT_BUCKET: {
          put: async () => {
            throw new Error("synthetic R2 failure");
          },
        } as unknown as R2Bucket,
      };
      await expect(
        archiveActivity(failed, connection, activityId),
      ).rejects.toThrow();
      expect(
        (
          await env.DB.prepare(
            "SELECT status FROM activity_files WHERE activity_id=?",
          )
            .bind(activityId)
            .first()
        )?.status,
      ).toBe("error");
      await archiveActivity(env, connection, activityId);
      await archiveActivity(env, connection, activityId);
      const file = await env.DB.prepare(
        "SELECT status,r2_key,sha256 FROM activity_files WHERE activity_id=?",
      )
        .bind(activityId)
        .first<{ status: string; r2_key: string; sha256: string }>();
      expect(file?.status).toBe("ready");
      expect(file?.sha256).toBe(await sha256(syntheticFit()));
      expect((await env.FIT_BUCKET.list()).objects).toHaveLength(1);
      expect(
        (await activityDetails(env, connection.user_id, activityId))
          .sampleCount,
      ).toBe(3);
      await env.FIT_BUCKET.put(
        file!.r2_key,
        new Uint8Array(syntheticFit().length),
        { customMetadata: { sha256: file!.sha256 } },
      );
      await expect(
        activityDetails(env, connection.user_id, activityId),
      ).rejects.toMatchObject({ code: "FIT_INTEGRITY_FAILED" });
    });
    it("repairs an orphan object after the D1 index commit fails", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(
        async () => new Response(syntheticFit()),
      );
      await env.DB.prepare(
        "UPDATE activity_files SET status='pending',r2_key=NULL WHERE activity_id=?",
      )
        .bind(activityId)
        .run();
      const failedDb = {
        prepare(sql: string) {
          if (sql.includes("SET status='ready',r2_key"))
            return {
              bind: () => ({
                run: async () => {
                  throw new Error("synthetic D1 write failure");
                },
              }),
            };
          return env.DB.prepare(sql);
        },
      } as unknown as D1Database;
      await expect(
        archiveActivity({ ...env, DB: failedDb }, connection, activityId),
      ).rejects.toThrow();
      expect(
        (
          await env.DB.prepare(
            "SELECT status FROM activity_files WHERE activity_id=?",
          )
            .bind(activityId)
            .first()
        )?.status,
      ).toBe("error");
      expect((await repairArchives(env)).recovered).toBe(1);
      expect(
        (await activityDetails(env, connection.user_id, activityId))
          .sampleCount,
      ).toBe(3);
    });
    it("splits historical activity searches into contiguous windows of at most 30 days", () => {
      const windows = activityWindows("2025-11-28", "2026-11-20");
      expect(windows).toHaveLength(12);
      expect(windows[0]?.start).toBe("2025-11-28");
      expect(windows.at(-1)?.end).toBe("2026-11-20");
      for (let i = 0; i < windows.length; i++) {
        const window = windows[i]!;
        expect(
          Date.parse(window.end) - Date.parse(window.start),
        ).toBeLessThanOrEqual(29 * 86400_000);
        if (i)
          expect(
            Date.parse(window.start) - Date.parse(windows[i - 1]!.end),
          ).toBe(86400_000);
      }
    });
    it("uses the Personal API summary endpoint without a display name", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = new URL(String(input));
        if (url.pathname === "/usersummary-service/usersummary/daily") {
          expect(url.searchParams.get("calendarDate")).toBe("2026-11-23");
          return json({ totalSteps: 1000, restingHeartRate: 50 });
        }
        return new Response(null, { status: 404 });
      });
      await syncHealthDay(env, connection, "2026-11-23");
      expect(
        await env.DB.prepare(
          "SELECT steps,resting_hr FROM daily_health WHERE local_date='2026-11-23'",
        ).first(),
      ).toEqual({ steps: 1000, resting_hr: 50 });
      await env.DB.prepare(
        "DELETE FROM daily_health WHERE local_date='2026-11-23'",
      ).run();
    });
    it("reads Personal API sleep summaries without a mobile display-name endpoint", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = new URL(String(input));
        if (url.pathname === "/sleep-service/sleep/dailySleepSummariesByDate") {
          expect(url.searchParams.get("startDate")).toBe("2026-11-24");
          expect(url.searchParams.get("endDate")).toBe("2026-11-24");
          return json([
            {
              sleepTimeSeconds: 27000,
              sleepScores: { overall: { value: 80 } },
            },
          ]);
        }
        return new Response(null, { status: 404 });
      });
      expect(
        (await syncHealthDay(env, connection, "2026-11-24")).unavailable,
      ).toBe(true);
      expect(
        await env.DB.prepare(
          "SELECT sleep_seconds,sleep_score FROM daily_health WHERE local_date='2026-11-24'",
        ).first(),
      ).toEqual({ sleep_seconds: 27000, sleep_score: 80 });
      await env.DB.prepare(
        "DELETE FROM daily_health WHERE local_date='2026-11-24'",
      ).run();
    });
    it("keeps true zeroes, records unavailable fields and maps health/training units", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = String(input);
        if (
          url.includes("dailySleepData") ||
          url.includes("dailySleepSummariesByDate")
        )
          return json({
            dailySleepDTO: {
              sleepTimeSeconds: 28800,
              sleepScores: { overall: { value: 88 } },
            },
          });
        if (url.includes("hrv-service"))
          return json({ hrvSummary: { lastNightAvg: 55 } });
        if (url.includes("usersummary"))
          return json({
            totalSteps: 0,
            restingHeartRate: 50,
            averageStressLevel: -1,
          });
        if (url.includes("dailyStress")) return json({ stressValuesArray: [] });
        if (url.includes("trainingreadiness")) return json([{ score: 81 }]);
        if (url.includes("maxmet"))
          return json([{ generic: { vo2MaxPreciseValue: 52.7 } }]);
        if (url.includes("trainingstatus"))
          return json({
            mostRecentTrainingStatus: {
              latestTrainingStatusData: {
                device: {
                  trainingStatus: 2,
                  acuteTrainingLoadDTO: {
                    dailyTrainingLoadAcute: 120,
                    minTrainingLoadChronic: 80,
                    maxTrainingLoadChronic: 180,
                  },
                },
              },
            },
          });
        throw new Error("Unexpected test upstream request");
      });
      await syncHealthDay(env, connection, "2026-11-26");
      await syncTrainingDay(env, connection, "2026-11-26");
      expect(
        await env.DB.prepare(
          "SELECT steps,sleep_seconds,hrv FROM daily_health",
        ).first(),
      ).toEqual({ steps: 0, sleep_seconds: 28800, hrv: 55 });
      expect(
        (await env.DB.prepare("SELECT stress FROM daily_health").first())
          ?.stress,
      ).toBeNull();
      expect(
        await env.DB.prepare(
          "SELECT vo2max,readiness,training_load FROM training_metrics",
        ).first(),
      ).toEqual({ vo2max: 52.7, readiness: 81, training_load: 120 });
      const loadRange = {
        training_load: 120,
        training_load_optimal_low: 80,
        training_load_optimal_high: 180,
      };
      const training = await dateRows(
        env,
        connection.user_id,
        "training_metrics",
        "2026-11-26",
        "2026-11-27",
      );
      expect(training.items[0]).toMatchObject(loadRange);
      expect(training.items[1]).toMatchObject({
        missing: true,
        training_load: null,
        training_load_optimal_low: null,
        training_load_optimal_high: null,
      });
      vi.mocked(fetch).mockImplementation(
        async () => new Response("", { status: 404 }),
      );
      expect(
        (await syncHealthDay(env, connection, "2026-11-26")).unavailable,
      ).toBe(true);
      expect(
        (await syncTrainingDay(env, connection, "2026-11-26")).unavailable,
      ).toBe(true);
      expect(
        (
          await dateRows(
            env,
            connection.user_id,
            "training_metrics",
            "2026-11-26",
            "2026-11-26",
          )
        ).items[0],
      ).toMatchObject(loadRange);
      expect(
        await env.DB.prepare(
          "SELECT steps,sleep_seconds,hrv FROM daily_health",
        ).first(),
      ).toEqual({ steps: 0, sleep_seconds: 28800, hrv: 55 });
      for (const empty of [null, {}, []]) {
        vi.mocked(fetch).mockImplementation(async () => json(empty));
        expect(
          (await syncHealthDay(env, connection, "2026-11-26")).unavailable,
        ).toBe(true);
        expect(
          await env.DB.prepare(
            "SELECT steps,sleep_seconds,hrv FROM daily_health",
          ).first(),
        ).toEqual({ steps: 0, sleep_seconds: 28800, hrv: 55 });
      }
    });
    it("persists daily ranges and Garmin HRV averages/baselines, preserving unavailable sources", async () => {
      const date = "2026-11-22";
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes("usersummary"))
          return json({
            averageStressLevel: 31,
            bodyBatteryLowestValue: 5,
            bodyBatteryHighestValue: 87,
          });
        if (url.includes("dailyStress"))
          return json({
            stressValuesArray: [
              [1, -1],
              [2, 0],
              [3, 93],
              [4, -2],
            ],
          });
        if (url.includes("hrv-service"))
          return json({
            hrvSummary: {
              lastNightAvg: 52,
              weeklyAvg: 49,
              baseline: { balancedLow: 41, balancedUpper: 65 },
            },
          });
        return new Response(null, { status: 404 });
      });
      try {
        await syncHealthDay(env, connection, date);
        const expected = {
          stress: 31,
          stress_min: 0,
          stress_max: 93,
          body_battery_min: 5,
          body_battery_max: 87,
          hrv: 52,
          hrv_weekly_avg: 49,
          hrv_baseline_low: 41,
          hrv_baseline_high: 65,
        };
        const result = await dateRows(
          env,
          connection.user_id,
          "daily_health",
          date,
          "2026-11-23",
        );
        expect(result.items[0]).toMatchObject(expected);
        expect(result.items[1]).toMatchObject({
          missing: true,
          stress_min: null,
          stress_max: null,
          body_battery_min: null,
          body_battery_max: null,
          hrv_weekly_avg: null,
          hrv_baseline_low: null,
          hrv_baseline_high: null,
        });
        vi.mocked(fetch).mockImplementation(async (input) =>
          String(input).includes("usersummary")
            ? json({
                averageStressLevel: 22,
                bodyBatteryLowestValue: 0,
                bodyBatteryHighestValue: 90,
              })
            : new Response(null, { status: 404 }),
        );
        await syncHealthDay(env, connection, date);
        const updated = await dateRows(
          env,
          connection.user_id,
          "daily_health",
          date,
          date,
        );
        expect(updated.items[0]).toMatchObject({
          ...expected,
          stress: 22,
          body_battery_min: 0,
          body_battery_max: 90,
        });
      } finally {
        await env.DB.prepare(
          "DELETE FROM daily_health WHERE connection_id=? AND local_date=?",
        )
          .bind(connection.id, date)
          .run();
      }
    });
    it("queues and completes initial history after the recent activity window", async () => {
      const introspector = await introspectWorkflow(env.SYNC_WORKFLOW);
      await introspector.modifyAll(async (modifier) => {
        await modifier.disableSleeps();
        await modifier.disableRetryDelays();
      });
      vi.spyOn(globalThis, "fetch").mockImplementation(async () => json([]));
      try {
        const first = await startSync(
          env,
          connection,
          "activities",
          "2026-11-21",
          "2026-11-27",
          "incremental",
          true,
        );
        const recent = await introspectWorkflowInstance(
          env.SYNC_WORKFLOW,
          first.id,
        );
        await recent!.waitForStatus("complete");
        const history = await env.DB.prepare(
          "SELECT id,start_date,end_date,status FROM sync_runs WHERE connection_id=? AND stream='activities' AND mode='backfill' ORDER BY started_at DESC LIMIT 1",
        )
          .bind(connection.id)
          .first<{
            id: string;
            start_date: string;
            end_date: string;
            status: string;
          }>();
        expect(history).toMatchObject({
          start_date: "2025-11-28",
          end_date: "2026-11-20",
        });
        const instance = await introspectWorkflowInstance(
          env.SYNC_WORKFLOW,
          history!.id,
        );
        await instance!.waitForStatus("complete");
        expect(await instance!.getOutput()).toMatchObject({
          status: "succeeded",
          count: 0,
        });
        await recent.dispose();
        await instance.dispose();
      } finally {
        await introspector.dispose();
        await env.DB.prepare(
          "DELETE FROM sync_cursors WHERE connection_id=? AND stream='activities'",
        )
          .bind(connection.id)
          .run();
      }
    });
    it("persists paginated historical windows through the real Workflow", async () => {
      const introspector = await introspectWorkflow(env.SYNC_WORKFLOW);
      await introspector.modifyAll(async (modifier) => {
        await modifier.disableSleeps();
        await modifier.disableRetryDelays();
      });
      const requests: string[] = [];
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = new URL(String(input));
        const from = url.searchParams.get("startDate")!;
        const end = url.searchParams.get("endDate")!;
        const offset = Number(url.searchParams.get("start"));
        requests.push(from + ":" + offset);
        expect(Date.parse(end) - Date.parse(from)).toBeLessThanOrEqual(
          29 * 86400_000,
        );
        const size = from === "2026-01-01" ? (offset === 0 ? 50 : 2) : 1;
        return json(
          Array.from({ length: size }, (_, i) => ({
            ...activity,
            activityId: 900000 + (from === "2026-01-01" ? offset + i : 1000),
            startTimeGMT: from + " 00:00:00",
            startTimeLocal: from + " 08:00:00",
          })),
        );
      });
      try {
        await startSync(
          env,
          connection,
          "activities",
          "2026-01-01",
          "2026-02-15",
          "backfill",
        );
        const instances = await introspector.get();
        await instances[0]!.waitForStatus("complete");
        expect(await instances[0]!.getOutput()).toMatchObject({
          status: "succeeded",
          count: 53,
        });
        expect(requests).toEqual([
          "2026-01-01:0",
          "2026-01-01:50",
          "2026-01-31:0",
        ]);
        expect(
          await env.DB.prepare(
            "SELECT count(*) n FROM activities WHERE connection_id=? AND local_date BETWEEN '2026-01-01' AND '2026-02-15'",
          )
            .bind(connection.id)
            .first(),
        ).toEqual({ n: 53 });
      } finally {
        await introspector.dispose();
        await env.DB.prepare(
          "DELETE FROM activities WHERE connection_id=? AND local_date BETWEEN '2026-01-01' AND '2026-02-15'",
        )
          .bind(connection.id)
          .run();
        await env.DB.prepare(
          "DELETE FROM sync_cursors WHERE connection_id=? AND stream='activities'",
        )
          .bind(connection.id)
          .run();
      }
    });
    it("runs a real Workflow, prevents duplicate active streams and advances checkpoints only on completed windows", async () => {
      const introspector = await introspectWorkflow(env.SYNC_WORKFLOW);
      await introspector.modifyAll(async (modifier) => {
        await modifier.disableSleeps();
        await modifier.disableRetryDelays();
      });
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
        await gate;
        return json({
          totalSteps: 100,
          dailySleepDTO: { sleepTimeSeconds: 20000 },
          hrvSummary: { lastNightAvg: 50 },
        });
      });
      try {
        const first = await startSync(
          env,
          connection,
          "health",
          "2026-11-25",
          "2026-11-25",
        );
        const duplicate = await startSync(
          env,
          connection,
          "health",
          "2026-11-25",
          "2026-11-25",
        );
        expect(duplicate.id).toBe(first.id);
        expect(duplicate.existing).toBe(true);
        release();
        const instances = await introspector.get();
        expect(instances.length).toBe(1);
        await instances[0]!.waitForStatus("complete");
        expect(await instances[0]!.getOutput()).toMatchObject({
          status: "succeeded",
          count: 1,
        });
        expect(
          (
            await env.DB.prepare(
              "SELECT checkpoint FROM sync_cursors WHERE connection_id=? AND stream='health'",
            )
              .bind(connection.id)
              .first()
          )?.checkpoint,
        ).toBe("2026-11-25");
      } finally {
        release();
        await introspector.dispose();
      }
    });
    it("retains 96 recent history rows without deleting an older live run", async () => {
      const ids = Array.from({ length: 101 }, (_, i) => "retention-" + i);
      try {
        await env.DB.batch(
          ids.map((id, i) =>
            env.DB.prepare(
              "INSERT INTO sync_runs(id,connection_id,stream,mode,start_date,end_date,status,started_at,updated_at) VALUES (?,?,?,'backfill','2026-11-01','2026-11-01',?,?,?)",
            ).bind(
              id,
              connection.id,
              i === 0 ? "devices" : "health",
              i === 0 ? "running" : "succeeded",
              new Date(Date.UTC(2030, 0, 1, 0, i)).toISOString(),
              new Date().toISOString(),
            ),
          ),
        );
        await pruneSyncHistory(env);
        expect(
          await env.DB.prepare(
            "SELECT count(*) n FROM sync_runs WHERE id LIKE 'retention-%'",
          ).first(),
        ).toEqual({ n: 97 });
        expect(
          await env.DB.prepare(
            "SELECT status FROM sync_runs WHERE id='retention-0'",
          ).first(),
        ).toEqual({ status: "running" });
        await env.DB.prepare(
          "UPDATE sync_runs SET status='succeeded' WHERE id='retention-0'",
        ).run();
        await pruneSyncHistory(env);
        expect(
          await env.DB.prepare(
            "SELECT count(*) n FROM sync_runs WHERE id LIKE 'retention-%'",
          ).first(),
        ).toEqual({ n: 96 });
      } finally {
        await env.DB.prepare(
          "DELETE FROM sync_runs WHERE id LIKE 'retention-%'",
        ).run();
      }
    });
    it("does not advance a cursor after exhausted rate-limit retries", async () => {
      const introspector = await introspectWorkflow(env.SYNC_WORKFLOW);
      await introspector.modifyAll(async (modifier) => {
        await modifier.disableSleeps();
        await modifier.disableRetryDelays();
      });
      vi.spyOn(globalThis, "fetch").mockImplementation(
        async () =>
          new Response("", { status: 429, headers: { "Retry-After": "120" } }),
      );
      try {
        await startSync(env, connection, "health", "2026-11-26", "2026-11-26");
        const instances = await introspector.get();
        await instances[0]!.waitForStatus("complete");
        expect(await instances[0]!.getOutput()).toMatchObject({
          status: "failed",
          code: "UPSTREAM_RATE_LIMITED",
        });
        expect(
          (
            await env.DB.prepare(
              "SELECT checkpoint FROM sync_cursors WHERE connection_id=? AND stream='health'",
            )
              .bind(connection.id)
              .first()
          )?.checkpoint,
        ).toBe("2026-11-25");
      } finally {
        await introspector.dispose();
      }
    });
  },
);
