<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from "vue";
import { Button } from "base-ui-vue";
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
  filterActivityHeatmap,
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
  loadingChange: [loading: boolean];
}>();
const year = ref<number | null>(null);
const tooltipId = useId();
const tooltip = ref<{
  date: string;
  text: string;
  left: number;
  top: number;
  above: boolean;
} | null>(null);
function showTooltip(event: Event, day: ActivityHeatmapDay) {
  const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect();
  const above = bounds.bottom + 48 > window.innerHeight;
  tooltip.value = {
    date: day.date,
    text: description(day),
    left: Math.max(12, Math.min(bounds.left, window.innerWidth - 332)),
    top: above ? bounds.top - 8 : bounds.bottom + 8,
    above,
  };
}
const sourceData = ref<ActivityHeatmap | null>(null);
const data = computed(() =>
  sourceData.value
    ? filterActivityHeatmap(sourceData.value, props.sport, props.sportGroup)
    : null,
);
const loading = ref(false);
const revealing = ref(false);
let finishPhase: (() => void) | undefined;
function waitPhase(milliseconds: number) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(finish, milliseconds);
    function finish() {
      clearTimeout(timer);
      finishPhase = undefined;
      resolve();
    }
    finishPhase = finish;
  });
}
const error = ref("");
const focusDate = ref("");
let requestId = 0;
const years = ref([Number(props.today.slice(0, 4))]);
const plot = ref<HTMLElement | null>(null);
const calendar = computed(() => {
  const range = data.value || activityHeatmapRange(year.value, props.today);
  return activityCalendar(range.start, range.end, data.value?.days || []);
});
const revealStyles = computed(() =>
  calendar.value.cells.map((_, index) => ({
    "--reveal-delay": `${(Math.floor(index / 7) / calendar.value.weekCount) * 700}ms`,
  })),
);
const today = computed(() => data.value?.today || props.today);
const hasRaces = computed(
  () =>
    (props.locale === "en" &&
      (!props.sportGroup ||
        props.sportGroup === "all" ||
        props.sportGroup === "running")) ||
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
    { value: "cycling", label: text("Cycling", "骑行") },
    { value: "hiking", label: text("Hiking", "徒步") },
    { value: "strength", label: text("Strength training", "力量训练") },
    { value: "other", label: text("Other activities", "其他运动") },
  ] as const;
  return categories.filter((category) =>
    props.locale === "en"
      ? !props.sportGroup ||
        props.sportGroup === "all" ||
        category.value === props.sportGroup
      : present.has(category.value),
  );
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
  finishPhase?.();
  revealing.value = false;
  emit("rangeChange", activityHeatmapRange(year.value, props.today));
  loading.value = true;
  error.value = "";
  focusDate.value = "";
  tooltip.value = null;
  sourceData.value = null;
  await nextTick();
  if (id !== requestId) return;
  const sweepStarted = performance.now();
  let result: ActivityHeatmap;
  try {
    const query = new URLSearchParams();
    if (year.value !== null) query.set("year", String(year.value));
    result = await api<ActivityHeatmap>(`${props.endpoint}?${query}`);
  } catch (e) {
    if (id === requestId) {
      loading.value = false;
      error.value =
        e instanceof ApiError && props.locale !== "en"
          ? e.message
          : text(
              "Unable to load the activity heatmap. Please try again.",
              "暂时无法读取运动热力图，请稍后重试。",
            );
    }
    return;
  }
  try {
    if (id !== requestId) return;
    const animate = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (animate) {
      await waitPhase(1100 - ((performance.now() - sweepStarted) % 1100));
      if (id !== requestId) return;
    }
    sourceData.value = result;
    years.value = result.years;
    revealing.value = animate;
    loading.value = false;
    await nextTick();
    if (id === requestId && plot.value)
      plot.value.scrollLeft = year.value === null ? plot.value.scrollWidth : 0;
    if (animate) await waitPhase(1100);
  } finally {
    if (id === requestId) {
      loading.value = false;
      revealing.value = false;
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
watch(data, (value) => emit("dataChange", value), { immediate: true });
watch(
  () => loading.value || revealing.value,
  (value) => emit("loadingChange", value),
  { immediate: true },
);
onBeforeUnmount(() => {
  requestId++;
  finishPhase?.();
});
watch(() => [year.value, props.refreshKey, props.today, props.endpoint], load, {
  immediate: true,
});
</script>
<template>
  <section
    class="activity-heatmap"
    aria-labelledby="activity-heatmap-title"
    :aria-busy="loading || revealing"
  >
    <div class="panel-heading heatmap-heading">
      <slot
        name="heading"
        id="activity-heatmap-title"
        :title="text('HEATMAP', '运动热力图')"
      >
        <h2 id="activity-heatmap-title" class="heatmap-title">
          {{ text("HEATMAP", "运动热力图") }}
        </h2>
      </slot>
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
    <p v-if="loading" class="heatmap-loading-status" role="status">
      {{ text("Loading activities…", "读取运动记录…") }}
    </p>
    <div v-if="error" class="heatmap-message" role="alert">
      {{ error }}
      <Button type="button" class="button secondary" @click="load">{{
        text("Retry", "重试")
      }}</Button>
    </div>
    <div
      v-if="loading && showSummary"
      class="heatmap-summary heatmap-summary-placeholder"
      aria-hidden="true"
    >
      <span />
    </div>
    <div v-else-if="showSummary" class="heatmap-summary">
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
    <div
      ref="plot"
      class="heatmap-plot"
      role="region"
      @scroll="tooltip = null"
      @keydown.esc="tooltip = null"
      :aria-label="
        year === null
          ? text('Activity calendar for the past year', '近一年运动日历')
          : text(`Activity calendar for ${year}`, `${year} 年运动日历`)
      "
    >
      <div class="heatmap-calendar" :style="{ '--weeks': calendar.weekCount }">
        <div
          class="heatmap-days"
          :class="{
            'heatmap-days-loading': loading,
            'heatmap-days-revealing': revealing,
          }"
          :aria-hidden="loading || undefined"
        >
          <template v-for="(day, index) in calendar.cells" :key="index">
            <span
              v-if="loading && day"
              class="heatmap-cell heatmap-cell-loading"
              :style="{
                animationDelay: `${(Math.floor(index / 7) / calendar.weekCount) * 700}ms`,
              }"
            />
            <button
              v-else-if="day"
              type="button"
              class="heatmap-cell"
              :style="revealStyles[index]"
              :data-date="day.date"
              :data-level="activityLevel(day)"
              :data-sport="day.sportCategory || 'other'"
              :data-race="day.raceCount > 0"
              :data-future="day.date > today"
              :data-selected="day.date === selectedDate"
              :disabled="!day.count || day.date > today"
              :aria-label="description(day)"
              :aria-describedby="
                tooltip?.date === day.date ? tooltipId : undefined
              "
              :tabindex="day.date === (focusDate || defaultFocus) ? 0 : -1"
              @focus="
                focusDate = day.date;
                showTooltip($event, day);
              "
              @blur="tooltip = null"
              @pointerenter="showTooltip($event, day)"
              @pointerleave="tooltip = null"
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
    <Teleport to="body">
      <div
        v-if="tooltip"
        :id="tooltipId"
        role="tooltip"
        class="heatmap-tooltip"
        :style="{
          left: `${tooltip.left}px`,
          top: `${tooltip.top}px`,
          transform: tooltip.above ? 'translateY(-100%)' : undefined,
        }"
      >
        {{ tooltip.text }}
      </div>
    </Teleport>
    <div
      class="heatmap-footer"
      :class="{ 'heatmap-footer-loading': loading }"
      :style="{ '--heatmap-grid-width': `${calendar.weekCount * 17 - 3}px` }"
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
.heatmap-title {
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
.heatmap-summary-placeholder {
  height: 38.4px;
  align-items: center;
}
.heatmap-summary-placeholder span {
  width: 160px;
  height: 18px;
  border-radius: var(--radius);
  background: var(--background-2);
}
.heatmap-summary small,
.heatmap-summary > span {
  font-size: 11px;
  font-weight: 400;
  color: var(--text-2);
}
.heatmap-plot {
  flex-shrink: 0;
  height: 120px;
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
  min-height: 12px;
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
  width: 14px;
  height: 14px;
  border-radius: 1px;
  background: var(--accent-warm-300);
}
.heatmap-calendar {
  width: max-content;
}
.heatmap-days {
  display: grid;
  grid-auto-flow: column;
  grid-template-rows: repeat(7, 14px);
  grid-template-columns: repeat(var(--weeks), 14px);
  gap: 3px;
}
.heatmap-days-revealing .heatmap-cell {
  animation: heatmap-reveal 360ms ease-in-out var(--reveal-delay) both;
}
.heatmap-days-loading .heatmap-cell,
.heatmap-days-revealing .heatmap-cell {
  transition: none;
}
.heatmap-cell-loading {
  animation: heatmap-loading-sweep 1.1s ease-in-out infinite;
}
@keyframes heatmap-loading-sweep {
  0%,
  24%,
  100% {
    background: var(--heatmap-empty);
  }
  12% {
    background: var(--heatmap-loading-sweep);
  }
}
@keyframes heatmap-reveal {
  0% {
    background: var(--heatmap-empty);
  }
  35% {
    background: var(--heatmap-loading-sweep);
  }
  100% {
    background: var(--cell-color);
  }
}
@media (prefers-reduced-motion: reduce) {
  .heatmap-cell-loading,
  .heatmap-days-revealing .heatmap-cell {
    animation: none;
  }
  .heatmap-days .heatmap-cell {
    transition: none;
  }
}
.heatmap-cell {
  --cell-color: var(--heatmap-empty);
  --heatmap-1: var(--heatmap-other-1);
  --heatmap-2: var(--heatmap-other-2);
  --heatmap-3: var(--heatmap-other-3);
  --heatmap-4: var(--heatmap-other-4);
  display: block;
  width: 14px;
  height: 14px;
  min-width: 0;
  padding: 0;
  border: 0;
  border-radius: 1px;
  background: var(--cell-color);
  transition: background-color 180ms ease-out;
}
.heatmap-cell,
.heatmap-cell:disabled,
.heatmap-cell[aria-disabled="true"] {
  cursor: default;
  opacity: 1;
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
.heatmap-cell[data-sport="cycling"] {
  --heatmap-1: var(--heatmap-cycling-1);
  --heatmap-2: var(--heatmap-cycling-2);
  --heatmap-3: var(--heatmap-cycling-3);
  --heatmap-4: var(--heatmap-cycling-4);
}
.heatmap-cell[data-sport="strength"] {
  --heatmap-1: var(--heatmap-strength-1);
  --heatmap-2: var(--heatmap-strength-2);
  --heatmap-3: var(--heatmap-strength-3);
  --heatmap-4: var(--heatmap-strength-4);
}
.heatmap-cell[data-sport="hiking"] {
  --heatmap-1: var(--heatmap-hiking-1);
  --heatmap-2: var(--heatmap-hiking-2);
  --heatmap-3: var(--heatmap-hiking-3);
  --heatmap-4: var(--heatmap-hiking-4);
}
.heatmap-cell[data-level="1"] {
  --cell-color: var(--heatmap-1);
}
.heatmap-cell[data-level="2"] {
  --cell-color: var(--heatmap-2);
}
.heatmap-cell[data-level="3"] {
  --cell-color: var(--heatmap-3);
}
.heatmap-cell[data-level="4"] {
  --cell-color: var(--heatmap-4);
}
.heatmap-cell[data-race="true"] {
  --cell-color: var(--accent-warm-300);
}
.heatmap-cell[data-selected="true"] {
  outline: 2px solid var(--text-1);
  outline-offset: 2px;
}
.heatmap-cell[data-future="true"] {
  opacity: 0.35;
  cursor: default;
}
.heatmap-days-revealing .heatmap-cell[data-future="true"] {
  opacity: 1;
}
.heatmap-padding {
  visibility: hidden;
}
.heatmap-tooltip {
  position: fixed;
  z-index: 60;
  pointer-events: none;
  width: max-content;
  max-width: calc(100vw - 24px);
  padding: 6px 10px;
  border-radius: 8px;
  background: var(--neutral-800);
  color: var(--neutral-25);
  box-shadow: 0 4px 12px color-mix(in srgb, var(--neutral-800) 12%, transparent);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.5;
  white-space: normal;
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
.heatmap-loading-status {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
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
