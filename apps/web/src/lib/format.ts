export function numeric(value: unknown, digits = 0): string {
  return typeof value === "number" && Number.isFinite(value)
    ? value.toLocaleString("zh-CN", { maximumFractionDigits: digits })
    : "—";
}
export function relativeDate(date: string, today: string): string {
  if (date === today) return "今天";
  if (Date.parse(today) - Date.parse(date) === 86_400_000) return "昨天";
  return date;
}
export function duration(seconds: number | null): string {
  if (seconds === null) return "—";
  const n = Math.round(seconds);
  const h = Math.floor(n / 3600);
  const m = Math.floor((n % 3600) / 60);
  return h ? `${h}小时 ${m}分` : `${m}分 ${n % 60}秒`;
}
export function pace(speed: number | null): string {
  if (speed === null || speed <= 0) return "—";
  const seconds = Math.round(1000 / speed);
  return `${Math.floor(seconds / 60)}′${String(seconds % 60).padStart(2, "0")}″`;
}
export function compactDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return "—";
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}
export function sportEmoji(type: string): string {
  if (type.startsWith("stand_up_paddleboarding")) return "🏄";
  if (type.includes("running")) return "🏃";
  if (type.includes("swimming")) return "🏊";
  if (type.includes("cycling")) return "🚴";
  return { walking: "🚶", hiking: "🥾", strength_training: "🏋️" }[type] || "🏅";
}
export const SPORT_NAMES: Readonly<Record<string, string>> = {
  running: "跑步",
  street_running: "跑步",
  cycling: "骑行",
  walking: "步行",
  hiking: "徒步",
  swimming: "游泳",
  lap_swimming: "泳池游泳",
  strength_training: "力量训练",
  treadmill_running: "跑步机",
  indoor_cycling: "室内骑行",
};
const ENGLISH_SPORT_NAMES: Readonly<Record<string, string>> = {
  running: "Running",
  street_running: "Running",
  cycling: "Cycling",
  walking: "Walking",
  hiking: "Hiking",
  swimming: "Swimming",
  lap_swimming: "Pool swimming",
  strength_training: "Strength training",
  treadmill_running: "Treadmill running",
  indoor_cycling: "Indoor cycling",
};
export const sportName = (type: string, locale: "zh" | "en" = "zh") =>
  (locale === "en" ? ENGLISH_SPORT_NAMES[type] : SPORT_NAMES[type]) || type;
