import { cacheHourlyWeather, weatherSettings } from "./weather";
import { APP_TIMEZONE } from "../config";
import type { Env } from "../env";
import type { Connection } from "../durable-objects/garmin-auth";
import { dateInZone, startSync } from "./sync";
import { repairArchives } from "./storage";
import { startTracks, trackCandidates } from "./tracks";
import { pruneSyncHistory } from "./sync-history";

export async function reconcileRuns(env: Env) {
  const rows = await env.DB.prepare(
    "SELECT id,workflow_id FROM sync_runs WHERE status IN ('queued','running') AND updated_at<? LIMIT 50",
  )
    .bind(new Date(Date.now() - 15 * 60_000).toISOString())
    .all<{ id: string; workflow_id: string }>();
  for (const run of rows.results) {
    try {
      const status = await (
        await env.SYNC_WORKFLOW.get(run.workflow_id)
      ).status();
      if (["errored", "terminated", "complete"].includes(status.status))
        await env.DB.prepare(
          "UPDATE sync_runs SET status='failed',error_code='WORKFLOW_INTERRUPTED',finished_at=?,updated_at=? WHERE id=? AND status IN ('queued','running')",
        )
          .bind(new Date().toISOString(), new Date().toISOString(), run.id)
          .run();
    } catch {
      /* Unknown state is not evidence of failure. Keep the stream lock. */
    }
  }
}
export async function runScheduled(env: Env, scheduledTime: number) {
  // Use the event's scheduled UTC time so delayed delivery keeps its original slot.
  const time = new Date(scheduledTime);
  const minute = time.getUTCMinutes();
  const hour = time.getUTCHours();
  const weeklyMaintenance =
    time.getUTCDay() === 0 && hour === 2 && minute === 30;
  const streams: string[] = [];
  if (minute === 2) streams.push("activities", "files", "weather");
  if (minute === 5) streams.push("health");
  if (hour === 2 && minute === 15) streams.push("training");
  if (weeklyMaintenance) streams.push("devices");
  if (!streams.length) return;

  await reconcileRuns(env);
  await pruneSyncHistory(env);
  if (weeklyMaintenance) await repairArchives(env);
  if (minute === 2) {
    const owners = await env.DB.prepare(
      "SELECT u.id AS user_id FROM user u LEFT JOIN owner_settings s ON s.user_id=u.id WHERE COALESCE(s.auto_sync,1)=1",
    ).all<{ user_id: string }>();
    for (const owner of owners.results) {
      try {
        await cacheHourlyWeather(env, owner.user_id, scheduledTime);
      } catch {
        console.warn(JSON.stringify({ event: "hourly_weather_failed" }));
      }
      if ((await trackCandidates(env, owner.user_id)).length) {
        try {
          await startTracks(env, owner.user_id);
        } catch {
          console.error(JSON.stringify({ event: "scheduled_tracks_failed" }));
        }
      }
    }
  }
  const rows = await env.DB.prepare(
    "SELECT c.* FROM provider_connections c LEFT JOIN owner_settings s ON s.user_id=c.user_id WHERE c.status='connected' AND COALESCE(s.auto_sync,1)=1",
  ).all<Connection>();
  for (const connection of rows.results) {
    const end = dateInZone(APP_TIMEZONE);
    for (const stream of streams) {
      if (
        stream === "weather" &&
        !(await weatherSettings(env, connection.user_id)).enabled
      )
        continue;
      if (stream === "training" && connection.auth_type === "personal_api")
        continue;
      const cursor = await env.DB.prepare(
        "SELECT checkpoint FROM sync_cursors WHERE connection_id=? AND stream=?",
      )
        .bind(connection.id, stream)
        .first<{ checkpoint: string }>();
      const overlap = stream === "weather" ? 11 : stream === "health" ? 3 : 7;
      const start = new Date(
        Math.max(
          Date.parse(cursor?.checkpoint || end) - overlap * 86_400_000,
          Date.parse(end) - 365 * 86_400_000,
        ),
      )
        .toISOString()
        .slice(0, 10);
      try {
        await startSync(env, connection, stream, start, end);
      } catch {
        console.error(
          JSON.stringify({ event: "scheduled_sync_failed", stream }),
        );
      }
    }
  }
}
