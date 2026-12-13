import {
  calendarForecast,
  weatherCandidates,
  weatherDiagnostics,
  syncActivityWeather,
} from "../services/weather";
import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from "cloudflare:workers";
import type { Env } from "../env";
import { pruneSyncHistory } from "../services/sync-history";
import { uploadSettings } from "../providers/garmin/config";
import {
  secondaryEnabled,
  type UploadCounts,
} from "../providers/garmin/secondary";
import { garminCommand, type Connection } from "../durable-objects/garmin-auth";
import {
  archiveActivity,
  daysBetween,
  activityWindows,
  syncActivityPage,
  syncHealthDay,
  syncTrainingDay,
  syncDevicesRecords,
  startSync,
} from "../services/sync";
import { ServiceError, safeCode } from "../lib/errors";

import {
  trackCandidates,
  rebuildTrack,
  trackStatus,
  TRACK_GENERATOR_VERSION,
} from "../services/tracks";

type Run = {
  id: string;
  connection_id: string;
  stream: string;
  start_date: string;
  end_date: string;
  status: string;
  initial_sync: number;
  mode: string;
};
export class SyncWorkflow extends WorkflowEntrypoint<Env, { runId: string }> {
  async run(event: WorkflowEvent<{ runId: string }>, step: WorkflowStep) {
    const run = await step.do("load-run", async () => {
      const value = await this.env.DB.prepare(
        "SELECT * FROM sync_runs WHERE id=?",
      )
        .bind(event.payload.runId)
        .first<Run>();
      if (!value) throw new Error("SYNC_RUN_NOT_FOUND");
      return value;
    });
    if (["cancelled", "succeeded"].includes(run.status))
      return { status: run.status };
    let count = 0;
    let partial = false;
    let secondaryError: string | undefined;
    let mirror = false;
    try {
      await step.do("mark-running", () =>
        this.env.DB.prepare(
          "UPDATE sync_runs SET status='running',updated_at=? WHERE id=? AND status='queued'",
        )
          .bind(new Date().toISOString(), run.id)
          .run()
          .then(() => true),
      );
      if (run.stream === "tracks") return await this.tracks(step, run);
      const row = await step.do("resolve-connection", async () => {
        const connection = await this.env.DB.prepare(
          "SELECT * FROM provider_connections WHERE id=? AND status=?",
        )
          .bind(run.connection_id, "connected")
          .first<Connection>();
        if (!connection) throw new Error("CONNECTION_DISABLED");
        return connection;
      });
      const settings = await step.do("settings", () =>
        this.env.DB.prepare("SELECT * FROM owner_settings WHERE user_id=?")
          .bind(row.user_id)
          .first<{
            archive_fit: number;
            health_history_days: number;
            activity_history_days: number;
          }>(),
      );
      type Progress = UploadCounts & {
        failed: number;
        reason: string | null;
        disabled?: boolean;
      };
      let progress: Progress = {
        uploaded: 0,
        skipped: 0,
        failed: 0,
        reason: null,
      };
      const saveProgress = async (value: Progress) => {
        await this.env.DB.prepare(
          "UPDATE sync_runs SET secondary_uploaded=?,secondary_skipped=?,secondary_failed=?,secondary_error=? WHERE id=? AND status='running'",
        )
          .bind(
            value.uploaded,
            value.skipped,
            value.failed,
            value.reason,
            run.id,
          )
          .run();
      };
      const stream = run.stream;
      if (
        secondaryEnabled(this.env) &&
        (stream === "activities" || stream === "health")
      ) {
        mirror = await step.do("secondary-settings", async () => {
          const enabled = (await uploadSettings(this.env, row.user_id))[stream];
          if (enabled) await saveProgress(progress);
          return enabled;
        });
      }
      const upload = async (
        name: string,
        query: { date: string } | { id: string },
      ) => {
        // Persist absolute totals so Workflow replay never increments a count twice.
        progress = await this.perform(step, name, row, run, async () => {
          const response = await garminCommand(this.env, {
            userId: row.user_id,
            connectionId: row.id,
            action: "date" in query ? "mirror-wellness" : "mirror",
            query,
          });
          const result = await response.json<
            UploadCounts & { reason?: string; disabled?: boolean }
          >();
          const next: Progress = {
            uploaded: progress.uploaded + result.uploaded,
            skipped: progress.skipped + result.skipped,
            failed: progress.failed + Number(Boolean(result.reason)),
            reason: result.reason ?? progress.reason,
            disabled: result.disabled,
          };
          await saveProgress(next);
          return next;
        });
        if (progress.disabled) mirror = false;
        if (progress.reason) {
          partial = true;
          secondaryError = progress.reason;
          if (
            ![
              "SECONDARY_INVALID_FILE",
              "SECONDARY_IMPORT_FAILED",
              "SECONDARY_PROVIDER_DATA_UNAVAILABLE",
              "SECONDARY_WELLNESS_TOO_LARGE",
            ].includes(progress.reason)
          )
            mirror = false;
        }
      };
      if (run.stream === "activities") {
        // Bound expensive upstream searches to 30-day windows. Each page is a
        // durable Workflow step, so retries resume without losing earlier windows.
        for (const window of activityWindows(run.start_date, run.end_date)) {
          let completed = false;
          for (let offset = 0; offset < 200_000; offset += 50) {
            const page = await this.perform(
              step,
              `activities-${window.start}-${offset}`,
              row,
              run,
              () =>
                syncActivityPage(
                  this.env,
                  row,
                  window.start,
                  window.end,
                  offset,
                  settings?.archive_fit !== 0,
                ),
            );
            count += page.count;
            for (const id of page.activityIds ?? []) {
              if (!mirror) break;
              await upload(`mirror-${window.start}-${offset}-${id}`, { id });
            }
            if (!page.hasMore) {
              completed = true;
              break;
            }
          }
          if (!completed) throw new ServiceError("SYNC_PAGINATION_LIMIT", 413);
        }
      } else if (run.stream === "files") {
        const files = await step.do("pending-files", () =>
          this.env.DB.prepare(
            "SELECT f.activity_id FROM activity_files f JOIN activities a ON a.id=f.activity_id JOIN provider_connections c ON c.id=a.connection_id WHERE c.user_id=? AND f.status<>'ready' ORDER BY a.start_time_utc DESC LIMIT 200",
          )
            .bind(row.user_id)
            .all<{ activity_id: string }>()
            .then((result) => result.results),
        );
        for (const file of files) {
          try {
            await this.perform(
              step,
              `file-${file.activity_id}`,
              row,
              run,
              async () => {
                await archiveActivity(this.env, row, file.activity_id);
                return true;
              },
            );
            count++;
          } catch (error) {
            if (
              error instanceof ServiceError &&
              [
                "CONNECTION_DISABLED",
                "SYNC_CANCELLED",
                "PROVIDER_REAUTH_REQUIRED",
              ].includes(error.code)
            )
              throw error;
            partial = true;
          }
        }
        const remaining = await step.do("remaining-files", () =>
          this.env.DB.prepare(
            "SELECT count(*) n FROM activity_files f JOIN activities a ON a.id=f.activity_id JOIN provider_connections c ON c.id=a.connection_id WHERE c.user_id=? AND f.status<>'ready'",
          )
            .bind(row.user_id)
            .first<{ n: number }>(),
        );
        partial ||= Boolean(remaining?.n);
      } else if (run.stream === "devices") {
        count += (
          await this.perform(step, "devices-records", row, run, () =>
            syncDevicesRecords(this.env, row, run.end_date),
          )
        ).count;
      } else if (run.stream !== "weather") {
        for (const date of daysBetween(run.start_date, run.end_date)) {
          const result = await this.perform(
            step,
            `${run.stream}-${date}`,
            row,
            run,
            () =>
              run.stream === "health"
                ? syncHealthDay(this.env, row, date)
                : syncTrainingDay(this.env, row, date),
          );
          count += result.count;
          partial ||= result.unavailable;
          if (run.stream === "health" && mirror)
            await upload(`wellness-${date}`, { date });
          if (result.unavailable)
            console.warn(
              JSON.stringify({
                event: "sync_partial_sources",
                stream: run.stream,
                date,
                sources: result.unavailableSources,
              }),
            );
        }
      }
      // Save weather before the activity or archive run reports completion.
      if (["activities", "files", "weather"].includes(run.stream)) {
        const candidates = await step.do("weather-candidates", () =>
          weatherCandidates(this.env, row.id, {
            start: run.start_date,
            end: run.end_date,
            force: run.mode === "backfill",
          }),
        );
        for (const item of candidates) {
          const result = await this.perform(
            step,
            `weather-${item.id}`,
            row,
            run,
            () => syncActivityWeather(this.env, row.user_id, item.id),
          );
          if (run.stream === "weather") count += result.count;
          // Account-level rejections affect all locations. Avoid repeating them for every activity.
          if (
            "errorCode" in result &&
            [
              "QWEATHER_SECURITY_RESTRICTION",
              "QWEATHER_INVALID_HOST",
              "QWEATHER_AUTHENTICATION_FAILED",
              "QWEATHER_FORBIDDEN",
              "QWEATHER_INSUFFICIENT_BALANCE",
              "QWEATHER_OVERDUE",
              "QWEATHER_HTTP_401",
              "QWEATHER_HTTP_403",
              "QWEATHER_HTTP_429",
              "QWEATHER_401",
              "QWEATHER_402",
              "QWEATHER_403",
              "QWEATHER_429",
            ].includes(result.errorCode || "")
          )
            break;
        }
      }
      if (run.stream === "weather") {
        await step.do("cache-daily-forecast", async () => {
          try {
            await calendarForecast(this.env, row.user_id);
          } catch (error) {
            console.warn(
              JSON.stringify({
                event: "daily_forecast_failed",
                code: safeCode(error),
              }),
            );
          }
          return true;
        });
        const diagnostic = await step.do("weather-coverage", () =>
          weatherDiagnostics(this.env, row.id, run.start_date, run.end_date),
        );
        partial = diagnostic.unavailable;
      }
      await step.do("commit-checkpoint", async () => {
        const now = new Date().toISOString();
        const status = await this.env.DB.prepare(
          "SELECT status FROM sync_runs WHERE id=?",
        )
          .bind(run.id)
          .first<{ status: string }>();
        if (status?.status === "cancelled")
          throw new ServiceError("SYNC_CANCELLED", 409);
        const statements: D1PreparedStatement[] = [];
        // Unsupported metrics do not prevent a completed date window checkpoint.
        if (run.stream !== "files" || !partial)
          statements.push(
            this.env.DB.prepare(
              "INSERT INTO sync_cursors SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM sync_runs r JOIN provider_connections c ON c.id=r.connection_id WHERE r.id=? AND r.status='running' AND c.status='connected') ON CONFLICT(connection_id,stream) DO UPDATE SET checkpoint=MAX(checkpoint,excluded.checkpoint),last_success_at=excluded.last_success_at",
            ).bind(row.id, run.stream, run.end_date, now, run.id),
          );
        statements.push(
          this.env.DB.prepare(
            "UPDATE provider_connections SET last_synced_at=? WHERE id=? AND status='connected' AND EXISTS(SELECT 1 FROM sync_runs WHERE id=? AND status='running')",
          ).bind(now, row.id, run.id),
        );
        statements.push(
          this.env.DB.prepare(
            "UPDATE sync_runs SET status=?,counts=?,finished_at=?,updated_at=?,error_code=? WHERE id=? AND status='running'",
          ).bind(
            partial ? "partial" : "succeeded",
            count,
            now,
            now,
            secondaryError ?? (partial ? "PARTIAL_DATA" : null),
            run.id,
          ),
        );
        await this.env.DB.batch(statements);
        return true;
      });
      if (run.stream === "activities" && settings?.archive_fit !== 0)
        await step.do("queue-fit", () =>
          startSync(this.env, row, "files", run.start_date, run.end_date).catch(
            () => ({ queued: false }),
          ),
        );
      if (
        run.initial_sync &&
        ["activities", "health", "training"].includes(run.stream)
      ) {
        const days =
          run.stream === "activities"
            ? settings?.activity_history_days || 365
            : settings?.health_history_days || 90;
        const start = new Date(
          Date.parse(run.end_date) - (days - 1) * 86400_000,
        )
          .toISOString()
          .slice(0, 10);
        const end = new Date(Date.parse(run.start_date) - 86400_000)
          .toISOString()
          .slice(0, 10);
        if (start <= end)
          await step.do("queue-history", async () => {
            const queued = await startSync(
              this.env,
              row,
              run.stream,
              start,
              end,
              "backfill",
            );
            // A concurrent incremental run must not be mistaken for the requested
            // history job. Retry this step instead of silently losing the window.
            if (queued.existing)
              throw new ServiceError("SYNC_STREAM_BUSY", 409);
            return queued;
          });
      }
      await step.do("prune-history", () => pruneSyncHistory(this.env));
      return { status: partial ? "partial" : "succeeded", count };
    } catch (error) {
      await step.do("mark-failed", async () => {
        const now = new Date().toISOString();
        await this.env.DB.prepare(
          "UPDATE sync_runs SET status=?,counts=CASE WHEN stream='tracks' THEN counts ELSE ? END,error_code=?,finished_at=?,updated_at=? WHERE id=? AND status IN ('queued','running')",
        )
          .bind(
            error instanceof ServiceError && error.code === "SYNC_CANCELLED"
              ? "cancelled"
              : "failed",
            count,
            safeCode(error),
            now,
            now,
            run.id,
          )
          .run();
        return true;
      });
      await step.do("prune-failed-history", () => pruneSyncHistory(this.env));
      return { status: "failed", code: safeCode(error), count };
    }
  }

  private async tracks(step: WorkflowStep, run: Run) {
    const userId = await step.do("track-owner", async () => {
      const row = await this.env.DB.prepare(
        "SELECT c.user_id FROM provider_connections c JOIN user u ON u.id=c.user_id WHERE c.id=?",
      )
        .bind(run.connection_id)
        .first<{ user_id: string }>();
      if (!row) throw new ServiceError("CONNECTION_NOT_FOUND", 404);
      return row.user_id;
    });
    const range = { start: run.start_date, end: run.end_date };
    const candidates = await step.do("track-candidates", () =>
      trackCandidates(this.env, userId, range),
    );
    let count = 0;
    for (const item of candidates) {
      const result = await step.do(
        `track-${item.id}-${item.sha256.slice(0, 16)}-v${TRACK_GENERATOR_VERSION}`,
        async () => {
          const current = await this.env.DB.prepare(
            "SELECT status FROM sync_runs WHERE id=?",
          )
            .bind(run.id)
            .first<{ status: string }>();
          if (current?.status !== "running")
            throw new ServiceError("SYNC_CANCELLED", 409);
          const result = await rebuildTrack(this.env, userId, item, run.id);
          await this.env.DB.prepare(
            "UPDATE sync_runs SET updated_at=?,counts=? WHERE id=? AND status='running'",
          )
            .bind(
              new Date().toISOString(),
              count + Number(["ready", "no_gps"].includes(result.status)),
              run.id,
            )
            .run();
          return result;
        },
      );
      if (["ready", "no_gps"].includes(result.status)) count++;
    }
    const status = await step.do("track-finish", async () => {
      const coverage = await trackStatus(this.env, userId, range);
      const status =
        coverage.pending || coverage.error ? "partial" : "succeeded";
      const now = new Date().toISOString();
      const saved = await this.env.DB.prepare(
        "UPDATE sync_runs SET status=?,counts=?,finished_at=?,updated_at=?,error_code=? WHERE id=? AND status='running'",
      )
        .bind(
          status,
          count,
          now,
          now,
          status === "partial" ? "PARTIAL_DATA" : null,
          run.id,
        )
        .run();
      return saved.meta.changes ? status : "cancelled";
    });
    await step.do("prune-track-history", () => pruneSyncHistory(this.env));
    return { status, count };
  }

  private async perform<T>(
    step: WorkflowStep,
    name: string,
    connection: Connection,
    run: Run,
    operation: () => Promise<T>,
  ): Promise<T> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const result = await step.do(`${name}-${attempt}`, async () => {
        const status = await this.env.DB.prepare(
          "SELECT c.status, r.status AS run_status FROM provider_connections c JOIN sync_runs r ON r.connection_id=c.id WHERE c.id=? AND r.id=?",
        )
          .bind(connection.id, run.id)
          .first<{ status: string; run_status: string }>();
        if (status?.run_status === "cancelled")
          return {
            ok: false as const,
            code: "SYNC_CANCELLED",
            status: 409,
            retryAfter: 0,
          };
        if (status?.status !== "connected")
          return {
            ok: false as const,
            code: "CONNECTION_DISABLED",
            status: 409,
            retryAfter: 0,
          };
        try {
          const value = await operation();
          await this.env.DB.prepare(
            "UPDATE sync_runs SET updated_at=? WHERE id=?",
          )
            .bind(new Date().toISOString(), run.id)
            .run();
          return { ok: true as const, value: JSON.stringify(value) };
        } catch (error) {
          return {
            ok: false as const,
            code: safeCode(error),
            status: error instanceof ServiceError ? error.status : 500,
            retryAfter: error instanceof ServiceError ? error.retryAfter : 0,
          };
        }
      });
      if (result.ok) return JSON.parse(result.value) as T;
      if (
        attempt === 2 ||
        ![
          "UPSTREAM_RATE_LIMITED",
          "UPSTREAM_NETWORK_ERROR",
          "UPSTREAM_UNAVAILABLE",
          "INTERNAL_ERROR",
        ].includes(result.code)
      )
        throw new ServiceError(result.code, result.status, result.retryAfter);
      await step.sleep(
        `${name}-backoff-${attempt}`,
        `${Math.max(result.retryAfter, 30 * 2 ** attempt)} seconds`,
      );
    }
    throw new ServiceError("SYNC_RETRY_EXHAUSTED", 502);
  }
}
