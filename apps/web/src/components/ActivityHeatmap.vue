<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import {
  Button,
  TooltipPopup,
  TooltipPortal,
  TooltipPositioner,
  TooltipRoot,
  TooltipTrigger,
} from "base-ui-vue";
import type {
  ActivityHeatmap,
  ActivityHeatmapDay,
  SportGroup,
} from "../../../../packages/shared/src";
import { activityHeatmapRange } from "../../../../packages/shared/src";
import { api, ApiError } from "../api";
import {
  activityCalendar,
  activityDayDescription,
  activityLevel,
} from "../lib/activity-heatmap";
import { numeric, pace } from "../lib/format";

const props = withDefaults(
  defineProps<{
    today: string;
    refreshKey: number;
    endpoint?: string;
    sport?: string;
    sportGroup?: SportGroup;
    selectedDate?: string;
    showSummary?: boolean;
    locale?: "zh" | "en";
  }>(),
  {
    endpoint: "/api/v1/activities/heatmap",
    sport: "",
    selectedDate: "",
    showSummary: true,
    locale: "zh",
  },
);
function text(en: string, zh: string) {
  return props.locale === "en" ? en : zh;
}
const emit = defineEmits<{
  rangeChange: [range: { start: string; end: string }];
  selectDate: [date: string];
  dataChange: [data: ActivityHeatmap | null];
}>();
const year = ref<number | null>(null);
const data = ref<ActivityHeatmap | null>(null);
const loading = ref(false);
const error = ref("");
const focusDate = ref("");
let requestId = 0;
const years = ref([Number(props.today.slice(0, 4))]);
const plot = ref<HTMLElement | null>(null);
const calendar = computed(() =>
  data.value
    ? activityCalendar(data.value.start, data.value.end, data.value.days)
    : { cells: [], weekCount: 54 },
);
const today = computed(() => data.value?.today || props.today);
const hasRaces = computed(() =>
  calendar.value.cells.some(
    (day) => day && day.date <= today.value && day.raceCount > 0,
  ),
);
const sportLegends = computed(() => {
  const present = new Set(
    calendar.value.cells
      .filter((day) => day && day.count > 0 && day.date <= today.value)
      .flatMap(
        (day) => day?.sportCategories ?? [day?.sportCategory || "other"],
      ),
  );
  const categories = [
    { value: "running", label: text("Running", "跑步") },
    { value: "swimming", label: text("Swimming", "游泳") },
    { value: "strength", label: text("Strength training", "力量训练") },
    { value: "other", label: text("Other activities", "其他运动") },
  ] as const;
  return categories.filter((category) => present.has(category.value));
});
const totalCount = computed(
  () => data.value?.days.reduce((sum, day) => sum + day.count, 0) || 0,
);
const totalSeconds = computed(() => {
  const known =
    data.value?.days.filter((day) => day.durationSeconds !== null) || [];
  return known.length
    ? known.reduce((sum, day) => sum + day.durationSeconds!, 0)
    : null;
});
const defaultFocus = computed(() => {
  const end = data.value?.end || today.value;
  const latest = data.value?.days
    .slice()
    .reverse()
    .find((day) => day.count > 0 && day.date <= today.value);
  return latest?.date || (end < today.value ? end : today.value);
});
function description(day: ActivityHeatmapDay) {
  if (day.date > today.value)
    return `${day.date} · ${text("Upcoming", "尚未到来")}`;
  return activityDayDescription(day, props.locale);
}
async function load() {
  const id = ++requestId;
  emit("dataChange", null);
  emit("rangeChange", activityHeatmapRange(year.value, props.today));
  loading.value = true;
  error.value = "";
  focusDate.value = "";
  data.value = null;
  try {
    const query = new URLSearchParams();
    if (year.value !== null) query.set("year", String(year.value));
    if (props.sport) query.set("sport", props.sport);
    if (props.sportGroup) query.set("sportGroup", props.sportGroup);
    const result = await api<ActivityHeatmap>(`${props.endpoint}?${query}`);
    if (id !== requestId) return;
    data.value = result;
    emit("dataChange", result);
    years.value = result.years;
  } catch (e) {
    if (id === requestId)
      error.value =
        e instanceof ApiError && props.locale !== "en"
          ? e.message
          : text(
              "Unable to load the activity heatmap. Please try again.",
              "暂时无法读取运动热力图，请稍后重试。",
            );
  } finally {
    if (id === requestId) {
      loading.value = false;
      await nextTick();
      if (id === requestId && plot.value)
        plot.value.scrollLeft =
          year.value === null ? plot.value.scrollWidth : 0;
    }
  }
}
function moveFocus(event: KeyboardEvent, index: number) {
  const offsets: Record<string, number> = {
    ArrowUp: -1,
    ArrowDown: 1,
    ArrowLeft: -7,
    ArrowRight: 7,
  };
  const offset = offsets[event.key];
  if (offset === undefined) return;
  event.preventDefault();
  let nextIndex = index + offset;
  let next = calendar.value.cells[nextIndex];
  while (next && (!next.count || next.date > today.value)) {
    nextIndex += offset;
    next = calendar.value.cells[nextIndex];
  }
  if (!next) return;
  const grid = (event.currentTarget as HTMLElement).parentElement;
  grid?.querySelector<HTMLButtonElement>(`[data-date="${next.date}"]`)?.focus();
}
watch(
  () => [
    year.value,
    props.refreshKey,
    props.today,
    props.sport,
    props.sportGroup,
  ],
  load,
  {
    immediate: true,
  },
);
</script>
<template>
  <section
    class="activity-heatmap"
    aria-labelledby="activity-heatmap-title"
    :aria-busy="loading"
  >
    <div class="panel-heading heatmap-heading">
      <h2 id="activity-heatmap-title">
        {{ text("Activity heatmap", "运动热力图") }}
      </h2>
      <div
        class="heatmap-years"
        role="group"
        :aria-label="text('Heatmap year', '热力图年份')"
      >
        <Button
          type="button"
          class="heatmap-year"
          :aria-pressed="year === null"
          @click="year = null"
          >{{ text("Past year", "近一年") }}</Button
        >
        <Button
          v-for="item in years"
          :key="item"
          type="button"
          class="heatmap-year"
          :aria-pressed="year === item"
          @click="year = year === item ? null : item"
          >{{ item }}</Button
        >
      </div>
      <select
        v-model="year"
        class="heatmap-year-select"
        :aria-label="text('Heatmap year', '热力图年份')"
      >
        <option :value="null">{{ text("Past year", "近一年") }}</option>
        <option v-for="item in years" :key="item" :value="item">
          {{ item }}
        </option>
      </select>
    </div>
    <p v-if="loading" class="heatmap-message" role="status">
      {{ text("Loading activities…", "读取运动记录…") }}
    </p>
    <div v-else-if="error" class="heatmap-message" role="alert">
      {{ error }}
      <Button type="button" class="button secondary" @click="load">{{
        text("Retry", "重试")
      }}</Button>
    </div>
    <p v-else-if="!totalCount" class="heatmap-message chart-empty">
      {{ text("No data yet", "暂无数据") }}
    </p>
    <template v-else>
      <div v-if="showSummary" class="heatmap-summary">
        <strong
          >{{ numeric(totalCount)
          }}<small> {{ text("activities", "次运动") }}</small></strong
        >
        <template v-if="data?.summary">
          <span
            >{{ numeric(data.summary.runningCount) }}
            {{ text("runs", "次跑步") }}</span
          >
          <span :title="text('Total running distance', '跑步总距离')"
            >{{
              numeric(
                data.summary.runningDistanceM === null
                  ? null
                  : data.summary.runningDistanceM / 1000,
                2,
              )
            }}
            {{ text("km", "千米") }}</span
          >
          <span
            v-if="'averagePaceSecondsPerKm' in data.summary"
            :title="
              text(
                'Distance-weighted running pace, using runs with valid distance and duration.',
                '按距离加权的跑步平均配速，仅统计距离和时长均有效的跑步',
              )
            "
            >{{ text("Average pace", "平均配速") }}
            {{
              pace(
                data.summary.averagePaceSecondsPerKm
                  ? 1000 / data.summary.averagePaceSecondsPerKm
                  : null,
              )
            }}</span
          >
        </template>
        <span v-else
          >{{ data?.days.length || 0 }} {{ text("active days", "个运动日") }} ·
          {{
            totalSeconds === null
              ? text("Duration unavailable", "时长暂无数据")
              : text(
                  `${numeric(totalSeconds / 3600, 1)} hours total`,
                  `累计 ${numeric(totalSeconds / 3600, 1)} 小时`,
                )
          }}</span
        >
      </div>
      <TooltipRoot v-slot="{ payload }">
        <div
          ref="plot"
          class="heatmap-plot"
          role="region"
          :aria-label="
            year === null
              ? text('Activity calendar for the past year', '近一年运动日历')
              : text(`Activity calendar for ${year}`, `${year} 年运动日历`)
          "
        >
          <div
            class="heatmap-calendar"
            :style="{ '--weeks': calendar.weekCount }"
          >
            <div class="heatmap-days">
              <template v-for="(day, index) in calendar.cells" :key="index">
                <TooltipTrigger
                  v-if="day"
                  type="button"
                  class="heatmap-cell"
                  :data-date="day.date"
                  :data-level="activityLevel(day)"
                  :data-sport="day.sportCategory || 'other'"
                  :data-race="day.raceCount > 0"
                  :data-future="day.date > today"
                  :data-selected="day.date === selectedDate"
                  :disabled="!day.count || day.date > today"
                  :aria-label="description(day)"
                  :payload="description(day)"
                  :delay="100"
                  :tabindex="day.date === (focusDate || defaultFocus) ? 0 : -1"
                  @focus="focusDate = day.date"
                  @keydown="moveFocus($event, index)"
                  @click="emit('selectDate', day.date)"
                />
                <span
                  v-else
                  class="heatmap-cell heatmap-padding"
                  aria-hidden="true"
                />
              </template>
            </div>
          </div>
        </div>
        <TooltipPortal>
          <TooltipPositioner
            class="heatmap-tooltip-positioner"
            position-method="fixed"
            :side-offset="8"
            :collision-padding="12"
          >
            <TooltipPopup class="heatmap-tooltip">{{ payload }}</TooltipPopup>
          </TooltipPositioner>
        </TooltipPortal>
      </TooltipRoot>
      <div
        class="heatmap-footer"
        :style="{ '--heatmap-grid-width': `${calendar.weekCount * 14 - 3}px` }"
      >
        <div class="heatmap-legends">
          <div v-if="hasRaces" class="heatmap-race-legend">
            <i aria-hidden="true" />{{ text("Race", "比赛") }}
          </div>
          <div
            v-for="category in sportLegends"
            :key="category.value"
            class="heatmap-sport-legend"
          >
            <i
              aria-hidden="true"
              :style="{ background: `var(--heatmap-${category.value}-2)` }"
            />{{ category.label }}
          </div>
        </div>
        <slot name="legend-end" />
      </div>
    </template>
  </section>
</template>
<style scoped>
.activity-heatmap {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 244px;
  overflow: hidden;
}
.activity-heatmap h2 {
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  padding-top: 2px;
}
.heatmap-heading {
  align-items: flex-start;
  flex-shrink: 0;
}
.heatmap-years {
  display: flex;
  gap: 6px;
  min-width: 0;
  margin-left: auto;
  overflow-x: auto;
  scrollbar-width: none;
}
.heatmap-year-select {
  display: none;
}
.heatmap-years::-webkit-scrollbar,
.heatmap-plot::-webkit-scrollbar {
  display: none;
}
.heatmap-year {
  flex-shrink: 0;
  min-height: 24px;
  padding: 0 6px;
  border: 0;
  border-radius: var(--radius);
  background: transparent;
  color: var(--text-2);
  font-size: 11px;
  font-weight: 400;
}
.heatmap-year:hover {
  color: var(--text-1);
}
.heatmap-year[aria-pressed="true"] {
  color: var(--text-1);
  font-weight: 700;
}
.heatmap-summary {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px 16px;
  flex-shrink: 0;
  margin: 16px 24px 12px;
}
.heatmap-summary strong {
  font-size: 24px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
.heatmap-summary small,
.heatmap-summary > span {
  font-size: 11px;
  font-weight: 400;
  color: var(--text-2);
}
.heatmap-plot {
  flex-shrink: 0;
  height: 99px;
  margin: 0 24px;
  padding: 4px 0 0;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
}
.heatmap-footer {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin: 16px 24px 8px;
}
.heatmap-legends {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 12px;
}
.heatmap-race-legend,
.heatmap-sport-legend {
  display: flex;
  align-items: center;
  flex-shrink: 0;
  gap: 5px;
  color: var(--text-2);
  font-size: 10px;
  line-height: 12px;
}
.heatmap-race-legend i,
.heatmap-sport-legend i {
  width: 11px;
  height: 11px;
  border-radius: 1px;
  background: var(--accent-warm-300);
}
.heatmap-calendar {
  width: max-content;
}
.heatmap-days {
  display: grid;
  grid-auto-flow: column;
  grid-template-rows: repeat(7, 11px);
  grid-template-columns: repeat(var(--weeks), 11px);
  gap: 3px;
}
.heatmap-cell {
  --heatmap-1: var(--heatmap-other-1);
  --heatmap-2: var(--heatmap-other-2);
  --heatmap-3: var(--heatmap-other-3);
  --heatmap-4: var(--heatmap-other-4);
  display: block;
  width: 11px;
  height: 11px;
  min-width: 0;
  padding: 0;
  border: 0;
  border-radius: 1px;
  background: var(--background-2);
}
.heatmap-cell[data-sport="running"] {
  --heatmap-1: var(--heatmap-running-1);
  --heatmap-2: var(--heatmap-running-2);
  --heatmap-3: var(--heatmap-running-3);
  --heatmap-4: var(--heatmap-running-4);
}
.heatmap-cell[data-sport="swimming"] {
  --heatmap-1: var(--heatmap-swimming-1);
  --heatmap-2: var(--heatmap-swimming-2);
  --heatmap-3: var(--heatmap-swimming-3);
  --heatmap-4: var(--heatmap-swimming-4);
}
.heatmap-cell[data-sport="strength"] {
  --heatmap-1: var(--heatmap-strength-1);
  --heatmap-2: var(--heatmap-strength-2);
  --heatmap-3: var(--heatmap-strength-3);
  --heatmap-4: var(--heatmap-strength-4);
}
.heatmap-cell[data-level="1"] {
  background: var(--heatmap-1);
}
.heatmap-cell[data-level="2"] {
  background: var(--heatmap-2);
}
.heatmap-cell[data-level="3"] {
  background: var(--heatmap-3);
}
.heatmap-cell[data-level="4"] {
  background: var(--heatmap-4);
}
.heatmap-cell[data-race="true"] {
  background: var(--accent-warm-300);
}
.heatmap-cell[data-selected="true"] {
  outline: 2px solid var(--text-1);
  outline-offset: 2px;
}
.heatmap-cell[data-future="true"] {
  opacity: 0.35;
  cursor: default;
}
.heatmap-padding {
  visibility: hidden;
}
.heatmap-tooltip-positioner {
  z-index: 60;
}
.heatmap-tooltip-positioner[data-anchor-hidden] {
  visibility: hidden;
}
.heatmap-tooltip {
  max-width: calc(100vw - 24px);
  padding: 6px 10px;
  border-radius: 8px;
  background: var(--neutral-800);
  color: var(--neutral-25);
  box-shadow: 0 4px 12px rgb(0 0 0 / 12%);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.5;
  white-space: nowrap;
}
.heatmap-message {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 16px;
  flex: 1;
  min-height: 0;
  padding: 24px;
  color: var(--text-2);
  font-size: 12px;
}
@media (max-width: 600px) {
  .heatmap-years {
    display: none;
  }
  .heatmap-year-select {
    display: block;
    flex-shrink: 0;
    width: 96px;
    height: 32px;
    margin-left: auto;
    padding: 0 8px;
    font-size: 11px;
  }
}
</style>
