<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from "vue";
import { Button } from "base-ui-vue";
import type { ActivitySummary } from "../../../../packages/shared/src";
import { api } from "../api";
import { compactDuration, numeric, sportName } from "../lib/format";
import Icon from "./Icon.vue";
const props = defineProps<{
  filters: { search: string; sport: string; start: string; end: string };
  month: string;
}>();
const now = new Date();
const month = computed(() => props.month);
const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
const earliestMonth = ref(month.value);
const sentinel = ref<HTMLElement | null>(null);
const loadingMore = ref(false);
const exhausted = ref(false);
const items = ref<ActivitySummary[]>([]);
const loading = ref(false);
const error = ref("");
const weekdays = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
const dayMs = 86400000;
function iso(date: Date) {
  return date.toISOString().slice(0, 10);
}
const dates = computed(() => {
  const first = new Date(`${earliestMonth.value}-01T00:00:00Z`);
  const selected = new Date(`${month.value}-01T00:00:00Z`);
  const last = new Date(
    Date.UTC(selected.getUTCFullYear(), selected.getUTCMonth() + 1, 0),
  );
  if (month.value === today.slice(0, 7))
    last.setTime(Date.parse(`${today}T00:00:00Z`));
  const start = first.getTime() - ((first.getUTCDay() + 6) % 7) * dayMs;
  const end = last.getTime() + (6 - ((last.getUTCDay() + 6) % 7)) * dayMs;
  return Array.from({ length: (end - start) / dayMs + 1 }, (_, i) =>
    iso(new Date(start + i * dayMs)),
  );
});
function category(type: string) {
  type = type.toLowerCase();
  if (type.includes("running")) return "running";
  if (type.includes("swimming")) return "swimming";
  if (type.includes("cycling") || type.includes("biking")) return "cycling";
  if (type.includes("hiking") || type.includes("walking")) return "hiking";
  if (type.includes("strength") || type === "weight_training")
    return "strength";
  return "other";
}
const categoryNames: Record<string, string> = {
  running: "跑步",
  swimming: "游泳",
  cycling: "骑行",
  hiking: "徒步 / 步行",
  strength: "力量训练",
  other: "其他运动",
};
const sportIcons: Record<string, string> = {
  running: "person-running",
  swimming: "person-swimming",
  cycling: "person-cycling",
  hiking: "person-walking",
  strength: "strength",
  other: "activity",
};
function totals(activities: ActivitySummary[]) {
  return {
    count: activities.length,
    distance: activities.reduce<number | null>(
      (sum, a) => (a.distance_m === null ? sum : (sum ?? 0) + a.distance_m),
      activities.length ? null : 0,
    ),
    duration: activities.reduce<number | null>(
      (sum, a) => (a.duration_s === null ? sum : (sum ?? 0) + a.duration_s),
      activities.length ? null : 0,
    ),
  };
}
const weeks = computed(() => {
  const byDay = new Map<string, ActivitySummary[]>();
  for (const item of items.value)
    byDay.set(item.local_date, [...(byDay.get(item.local_date) ?? []), item]);
  return Array.from({ length: dates.value.length / 7 }, (_, i) => {
    const days = dates.value
      .slice(i * 7, i * 7 + 7)
      .map((date) => ({ date, items: byDay.get(date) ?? [] }));
    const activities = days.flatMap((d) => d.items);
    const groups = new Map<string, ActivitySummary[]>();
    for (const activity of activities) {
      const key = category(activity.sport_type);
      const group = groups.get(key) ?? [];
      group.push(activity);
      groups.set(key, group);
    }
    return {
      start: days[0].date,
      days,
      total: totals(activities),
      sports: [...groups.entries()].map(([category, group]) => ({
        category,
        ...totals(group),
      })),
    };
  }).reverse();
});
let request = 0;
let observer: IntersectionObserver | undefined;
watch(
  sentinel,
  (element) => {
    observer?.disconnect();
    if (!element) return;
    observer = new IntersectionObserver(
      (entries) => {
        if (
          entries.some((entry) => entry.isIntersecting) &&
          !loading.value &&
          !error.value &&
          !exhausted.value
        )
          void load(true);
      },
      { rootMargin: "300px" },
    );
    observer.observe(element);
  },
  { flush: "post" },
);
onBeforeUnmount(() => {
  request++;
  observer?.disconnect();
});
async function load(more = false) {
  if (more && (loading.value || exhausted.value)) return;
  const version = ++request;
  loading.value = true;
  loadingMore.value = more;
  error.value = "";
  let nextMonth = month.value;
  let rangeEnd: string;
  let rangeStart: string;
  if (more) {
    const previous = new Date(`${earliestMonth.value}-01T00:00:00Z`);
    previous.setUTCMonth(previous.getUTCMonth() - 1);
    nextMonth = iso(previous).slice(0, 7);
    rangeStart = iso(
      new Date(previous.getTime() - ((previous.getUTCDay() + 6) % 7) * dayMs),
    );
    rangeEnd = iso(new Date(Date.parse(`${dates.value[0]}T00:00:00Z`) - dayMs));
  } else {
    earliestMonth.value = month.value;
    exhausted.value = false;
    items.value = [];
    rangeStart = dates.value[0];
    rangeEnd = dates.value[dates.value.length - 1];
  }
  const start =
    props.filters.start > rangeStart ? props.filters.start : rangeStart;
  const end =
    props.filters.end && props.filters.end < rangeEnd
      ? props.filters.end
      : rangeEnd;
  try {
    const result: ActivitySummary[] = [];
    if (start <= end) {
      let cursor: string | null = null;
      do {
        const query = new URLSearchParams({ limit: "100", start, end });
        if (props.filters.search) query.set("search", props.filters.search);
        if (props.filters.sport) query.set("sport", props.filters.sport);
        if (cursor) query.set("cursor", cursor);
        const data = await api<{
          items: ActivitySummary[];
          nextCursor: string | null;
        }>(`/api/v1/activities?${query}`);
        if (version !== request) return;
        result.push(...data.items);
        cursor = data.nextCursor;
      } while (cursor);
    }
    if (version !== request) return;
    if (more) earliestMonth.value = nextMonth;
    const unique = new Map(
      (more ? [...items.value, ...result] : result).map((item) => [
        item.id,
        item,
      ]),
    );
    items.value = [...unique.values()];
    exhausted.value =
      !!props.filters.start && rangeStart <= props.filters.start;
  } catch (e) {
    if (version === request)
      error.value = e instanceof Error ? e.message : "日历加载失败";
  } finally {
    if (version === request) loading.value = false;
  }
}
watch([month, () => props.filters], () => load(), { immediate: true });
</script>

<template>
  <section class="activity-calendar" aria-label="运动日历" :aria-busy="loading">
    <p v-if="loading && !loadingMore" class="chart-empty" role="status">
      读取日历中…
    </p>
    <div v-if="error" class="calendar-error" role="alert">
      {{ error }}
      <Button class="button secondary" @click="load(loadingMore)">重试</Button>
    </div>
    <div
      v-if="!loading || loadingMore"
      class="calendar-scroll"
      tabindex="0"
      role="region"
      aria-label="每周运动，窄屏可横向滚动"
    >
      <table class="calendar-grid">
        <thead>
          <tr>
            <th scope="col">每周总计</th>
            <th v-for="day in weekdays" :key="day" scope="col">{{ day }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="week in weeks" :key="week.start">
            <th scope="row" class="week-summary">
              <div class="week-range">
                {{ week.start.slice(5).replace("-", "/") }} —
                {{ week.days[6].date.slice(5).replace("-", "/") }}
              </div>
              <strong>{{ week.total.count }} 次运动</strong>
              <div class="week-total">
                {{ compactDuration(week.total.duration) }} ·
                {{
                  numeric(
                    week.total.distance === null
                      ? null
                      : week.total.distance / 1000,
                    2,
                  )
                }}
                km
              </div>
              <div
                v-for="sport in week.sports"
                :key="sport.category"
                class="sport-total"
                :data-sport="sport.category"
              >
                <div>
                  <Icon :name="sportIcons[sport.category]" :size="16" /><span>{{
                    categoryNames[sport.category]
                  }}</span
                  ><span>{{ sport.count }} 次</span>
                </div>
                <p>
                  {{ compactDuration(sport.duration) }} ·
                  {{
                    numeric(
                      sport.distance === null ? null : sport.distance / 1000,
                      2,
                    )
                  }}
                  km
                </p>
              </div>
              <span v-if="!week.total.count" class="no-activity">暂无运动</span>
            </th>
            <td
              v-for="day in week.days"
              :key="day.date"
              :class="{
                'outside-month': !day.date.startsWith(month),
                'is-today': day.date === today,
              }"
            >
              <time :datetime="day.date" class="day-date"
                >{{ day.date.slice(5).replace("-", "/")
                }}<span v-if="day.date === today"> 今天</span></time
              >
              <RouterLink
                v-for="item in day.items"
                :key="item.id"
                :to="`/dashboard/activities/${item.id}`"
                class="calendar-activity"
                :data-sport="category(item.sport_type)"
              >
                <div class="activity-sport">
                  <Icon
                    :name="sportIcons[category(item.sport_type)]"
                    :size="16"
                  />{{ sportName(item.sport_type) }}
                </div>
                <strong>{{ item.name }}</strong>
                <div class="activity-metrics">
                  <span
                    >{{
                      numeric(
                        item.distance_m === null
                          ? null
                          : item.distance_m / 1000,
                        2,
                      )
                    }}
                    km</span
                  >
                  <span>{{ compactDuration(item.duration_s) }}</span>
                </div>
              </RouterLink>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="loading && loadingMore" class="chart-empty" role="status">
      读取中…
    </p>
    <div
      v-if="!loading && !error && !exhausted"
      ref="sentinel"
      class="calendar-sentinel"
      aria-hidden="true"
    />
  </section>
</template>

<style scoped>
.calendar-sentinel {
  height: 1px;
}
.calendar-scroll {
  overflow-x: auto;
}
.calendar-grid {
  width: 100%;
  min-width: 1150px;
  border-collapse: collapse;
  table-layout: fixed;
  text-align: left;
}
th,
td {
  border-right: 1px solid var(--border-1);
  border-bottom: 1px solid var(--border-1);
  vertical-align: top;
  padding: 10px;
}
th:last-child,
td:last-child {
  border-right: 0;
}
tr:last-child > * {
  border-bottom: 0;
}
thead th {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-2);
  background: var(--background-2);
}
th:first-child {
  width: 196px;
}
.week-summary {
  background: var(--background-2);
  font-size: 12px;
  font-weight: 400;
}
.week-range {
  color: var(--text-2);
  font-size: 11px;
  margin-bottom: 12px;
}
.week-summary > strong {
  font-size: 14px;
  font-weight: 600;
}
.week-total {
  margin: 4px 0 12px;
  color: var(--text-2);
  font-size: 11px;
}
.sport-total {
  border-top: 1px solid var(--border-1);
  padding: 8px 0;
}
.sport-total > div {
  display: flex;
  align-items: center;
  gap: 6px;
}
.sport-total svg {
  color: var(--sport-color);
}
.sport-total > div > span:last-child {
  margin-left: auto;
  color: var(--text-2);
  font-size: 10px;
}
.sport-total p {
  margin: 4px 0 0 22px;
  font-size: 11px;
}
.no-activity {
  color: var(--text-3);
  font-size: 11px;
}
td {
  height: 160px;
}
.day-date {
  display: block;
  color: var(--text-2);
  font-size: 11px;
  margin-bottom: 12px;
}
.outside-month .day-date {
  color: var(--text-3);
}
.is-today {
  background: var(--primary-50);
}
.is-today .day-date {
  color: var(--primary-600);
  font-weight: 600;
}
.calendar-activity {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 9px;
  margin-bottom: 8px;
  border: 1px solid var(--border-1);
  border-radius: var(--radius);
  background: var(--background-1);
  font-size: 11px;
  white-space: normal;
  overflow-wrap: anywhere;
}
.calendar-activity:hover {
  background: var(--list-hover);
}
.calendar-activity strong {
  font-weight: 550;
}
.activity-metrics {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  color: var(--text-2);
  white-space: nowrap;
}
.activity-sport {
  display: flex;
  gap: 5px;
  align-items: center;
  color: var(--sport-color);
  font-size: 10px;
}
[data-sport] {
  --sport-color: var(--text-2);
}
[data-sport="running"] {
  --sport-color: var(--accent-cold-400);
}
[data-sport="swimming"] {
  --sport-color: var(--primary-500);
}
[data-sport="cycling"] {
  --sport-color: var(--success);
}
[data-sport="hiking"] {
  --sport-color: var(--hiking-600);
}
[data-sport="strength"] {
  --sport-color: var(--danger);
}
.calendar-error {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 24px;
}
</style>
