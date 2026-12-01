import type { Env } from "../env";
import type {
  PublicOverview,
  RunningTotals,
  SportGroup,
} from "../../../../packages/shared/src";
import { sportGroupClause } from "./sport-groups";
const DAY = 86400000;
const date = (time: number) => new Date(time).toISOString().slice(0, 10);
export function weekStart(value: string) {
  const time = Date.parse(value + "T00:00:00Z");
  return date(time - ((new Date(time).getUTCDay() + 6) % 7) * DAY);
}
export function percentChange(current: number | null, previous: number | null) {
  if (current === null || previous === null) return null;
  return previous === 0
    ? current === 0
      ? 0
      : null
    : ((current - previous) / previous) * 100;
}
export async function activityWeekStreaks(
  env: Env,
  userId: string,
  today: string,
  sportGroup: SportGroup | null = null,
) {
  const activeWeeks = await env.DB.prepare(
    `SELECT DISTINCT date(a.local_date,'-' || ((CAST(strftime('%w',a.local_date) AS INTEGER)+6)%7) || ' days') AS start
    FROM activities a JOIN provider_connections c ON c.id=a.connection_id WHERE c.user_id=? AND a.local_date<=? AND ${sportGroupClause(sportGroup)} ORDER BY start`,
  )
    .bind(userId, today)
    .all<{ start: string }>();
  const streaks = new Map<string, number>();
  let previous = "";
  let streak = 0;
  for (const { start } of activeWeeks.results) {
    streak =
      Date.parse(start) - Date.parse(previous) === 7 * DAY ? streak + 1 : 1;
    streaks.set(start, streak);
    previous = start;
  }
  return streaks;
}
export async function publicOverview(
  env: Env,
  userId: string,
  today: string,
  sportGroup: SportGroup | null = null,
): Promise<PublicOverview> {
  const monthStart = today.slice(0, 7) + "-01";
  const previousStart = new Date(monthStart + "T00:00:00Z");
  previousStart.setUTCMonth(previousStart.getUTCMonth() - 1);
  const currentWeek = weekStart(today);
  const calendarStart = date(Date.parse(currentWeek + "T00:00:00Z") - 28 * DAY);
  async function totals(start: string, end: string): Promise<RunningTotals> {
    const row = await env.DB.prepare(
      `SELECT COUNT(*) AS count,SUM(a.duration_s) AS durationSeconds,SUM(a.distance_m) AS distanceM
      FROM activities a JOIN provider_connections c ON c.id=a.connection_id
      WHERE c.user_id=? AND a.local_date>=? AND a.local_date<=? AND ${sportGroupClause(sportGroup ?? "running")}`,
    )
      .bind(userId, start, end)
      .first<RunningTotals>();
    return row?.count ? row : { count: 0, durationSeconds: 0, distanceM: 0 };
  }
  const [all, month, previous, days, streaks] = await Promise.all([
    totals("1970-01-01", today),
    totals(monthStart, today),
    totals(
      date(previousStart.getTime()),
      date(Date.parse(monthStart + "T00:00:00Z") - DAY),
    ),
    env.DB.prepare(
      `SELECT a.local_date AS date,a.sport_type AS sport,SUM(a.duration_s) AS duration FROM activities a
      JOIN provider_connections c ON c.id=a.connection_id WHERE c.user_id=? AND a.local_date BETWEEN ? AND ?
      AND ${sportGroupClause(sportGroup)} GROUP BY a.local_date,a.sport_type ORDER BY a.local_date,duration DESC,a.sport_type`,
    )
      .bind(userId, calendarStart, today)
      .all<{ date: string; sport: string }>(),
    activityWeekStreaks(env, userId, today, sportGroup),
  ]);
  const byDay = new Map<string, string[]>();
  for (const row of days.results)
    byDay.set(row.date, [...(byDay.get(row.date) ?? []), row.sport]);
  return {
    today,
    totals: all,
    month,
    changes: {
      count: percentChange(month.count, previous.count),
      durationSeconds: percentChange(
        month.durationSeconds,
        previous.durationSeconds,
      ),
      distanceM: percentChange(month.distanceM, previous.distanceM),
    },
    weeks: Array.from({ length: 5 }, (_, index) => {
      const start = date(
        Date.parse(calendarStart + "T00:00:00Z") + index * 7 * DAY,
      );
      return {
        start,
        active: streaks.has(start),
        streak: streaks.get(start) ?? 0,
        days: Array.from({ length: 7 }, (_, day) => {
          const value = date(Date.parse(start + "T00:00:00Z") + day * DAY);
          return { date: value, sports: byDay.get(value) ?? [] };
        }),
      };
    }),
  };
}
