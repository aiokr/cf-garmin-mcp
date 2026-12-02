import type {
  ActivityHeatmap,
  ActivityHeatmapDay,
  HeatmapSportCategory,
  SportGroup,
} from "../../../../packages/shared/src";

export function filterActivityHeatmap(
  data: ActivityHeatmap,
  sport: string,
  sportGroup?: SportGroup,
): ActivityHeatmap {
  if ((!sport && (!sportGroup || sportGroup === "all")) || !data.sportDays)
    return data;
  const dates = new Map<
    string,
    Map<HeatmapSportCategory, ActivityHeatmapDay>
  >();
  for (const day of data.sportDays) {
    if (sport && day.sport !== sport) continue;
    if (sportGroup && sportGroup !== "all" && day.sportGroup !== sportGroup)
      continue;
    const category = day.sportCategory || "other";
    const categories = dates.get(day.date) || new Map();
    dates.set(day.date, categories);
    const current = categories.get(category);
    categories.set(category, {
      date: day.date,
      sportCategory: category,
      count: (current?.count || 0) + day.count,
      raceCount: (current?.raceCount || 0) + day.raceCount,
      distanceM: sumNullable(current?.distanceM, day.distanceM),
      durationSeconds: sumNullable(
        current?.durationSeconds,
        day.durationSeconds,
      ),
    });
  }
  const days = [...dates.values()].map((categories) => {
    const ranked = [...categories.values()].sort(
      (a, b) =>
        (b.durationSeconds || 0) - (a.durationSeconds || 0) ||
        b.count - a.count ||
        a.sportCategory!.localeCompare(b.sportCategory!),
    );
    return ranked.reduce<ActivityHeatmapDay>(
      (total, day) => ({
        ...total,
        count: total.count + day.count,
        raceCount: total.raceCount + day.raceCount,
        distanceM: sumNullable(total.distanceM, day.distanceM),
        durationSeconds: sumNullable(
          total.durationSeconds,
          day.durationSeconds,
        ),
      }),
      {
        date: ranked[0].date,
        count: 0,
        raceCount: 0,
        distanceM: null,
        durationSeconds: null,
        sportCategory: ranked[0].sportCategory,
        sportCategories: ranked.map((day) => day.sportCategory!),
      },
    );
  });
  return {
    ...data,
    days,
    // Exact sport filters use the filtered day totals rather than all running totals.
    summary: sport
      ? undefined
      : sportGroup === "running"
        ? data.summary
        : data.summary && {
            runningCount: 0,
            runningDistanceM: 0,
            ...("averagePaceSecondsPerKm" in data.summary
              ? { averagePaceSecondsPerKm: null }
              : {}),
          },
  };
}

function sumNullable(a: number | null | undefined, b: number | null) {
  return a == null && b === null ? null : (a || 0) + (b || 0);
}

const DAY_MS = 86_400_000;
export function activityDayDescription(
  day: ActivityHeatmapDay,
  locale: "zh" | "en" = "zh",
): string {
  const english = locale === "en";
  const prefix =
    day.raceCount > 0 ? (english ? "Race day · " : "比赛日 · ") : "";
  if (english && !day.count) return `${day.date} · No activity`;
  if (day.count && day.durationSeconds === null)
    return `${prefix}${day.date} · ${english ? "Activity duration unavailable" : "运动时长暂无数据"}`;
  const minutes = Math.floor(Math.max(0, day.durationSeconds || 0) / 60);
  const hours = Math.floor(minutes / 60);
  const duration = hours
    ? `${hours}h${String(minutes % 60).padStart(2, "0")}m`
    : `${minutes}m`;
  return `${prefix}${day.date} · ${english ? "Activity" : "运动"} ${duration}`;
}

export function activityLevel(day: ActivityHeatmapDay): number {
  if (!day.count) return 0;
  const minutes = (day.durationSeconds || 0) / 60;
  return minutes <= 30 ? 1 : minutes <= 60 ? 2 : minutes <= 90 ? 3 : 4;
}

// UTC arithmetic keeps the calendar independent of the browser's timezone/DST.
export function activityCalendar(
  start: string,
  end: string,
  days: ActivityHeatmapDay[],
) {
  const first = Date.parse(`${start}T00:00:00Z`);
  const offset = (new Date(first).getUTCDay() + 6) % 7;
  const dayCount = (Date.parse(`${end}T00:00:00Z`) - first) / DAY_MS + 1;
  const weekCount = Math.ceil((offset + dayCount) / 7);
  const byDate = new Map(days.map((day) => [day.date, day]));
  const cells = Array.from({ length: weekCount * 7 }, (_, index) => {
    const dayIndex = index - offset;
    if (dayIndex < 0 || dayIndex >= dayCount) return null;
    const date = new Date(first + dayIndex * DAY_MS).toISOString().slice(0, 10);
    return (
      byDate.get(date) || {
        date,
        count: 0,
        raceCount: 0,
        distanceM: null,
        durationSeconds: null,
      }
    );
  });
  return { cells, weekCount };
}
