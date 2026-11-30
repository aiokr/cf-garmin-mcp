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
} from "../../../../packages/shared/src";
import { api } from "../api";
import {
  activityCalendar,
  activityDayDescription,
  activityLevel,
} from "../lib/activity-heatmap";
import { numeric } from "../lib/format";

const props = defineProps<{ today: string; refreshKey: number }>();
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
  return end < today.value ? end : today.value;
});
function description(day: ActivityHeatmapDay) {
  if (day.date > today.value) return `${day.date} · 尚未到来`;
  return activityDayDescription(day);
}
async function load() {
  const id = ++requestId;
  loading.value = true;
  error.value = "";
  focusDate.value = "";
  data.value = null;
  try {
    const result = await api<ActivityHeatmap>(
      `/api/v1/activities/heatmap${year.value === null ? "" : `?year=${year.value}`}`,
    );
    if (id !== requestId) return;
    data.value = result;
    years.value = result.years;
  } catch (e) {
    if (id === requestId)
      error.value = e instanceof Error ? e.message : "加载失败";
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
  const next = calendar.value.cells[index + offset];
  if (!next || next.date > today.value) return;
  const grid = (event.currentTarget as HTMLElement).parentElement;
  grid?.querySelector<HTMLButtonElement>(`[data-date="${next.date}"]`)?.focus();
}
watch(() => [year.value, props.refreshKey, props.today], load, {
  immediate: true,
});
</script>
<template>
  <section
    class="activity-heatmap"
    aria-labelledby="activity-heatmap-title"
    :aria-busy="loading"
  >
    <div class="panel-heading heatmap-heading">
      <h2 id="activity-heatmap-title">运动热力图</h2>
      <div class="heatmap-years" role="group" aria-label="热力图年份">
        <Button
          type="button"
          class="heatmap-year"
          :aria-pressed="year === null"
          @click="year = null"
          >近一年</Button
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
    </div>
    <p v-if="loading" class="heatmap-message" role="status">读取运动记录…</p>
    <p v-else-if="error" class="heatmap-message" role="alert">{{ error }}</p>
    <p v-else-if="!totalCount" class="heatmap-message chart-empty">暂无数据</p>
    <template v-else>
      <div class="heatmap-summary">
        <strong>{{ numeric(totalCount) }}<small> 次运动</small></strong>
        <span
          >{{ data?.days.length || 0 }} 个运动日 ·
          {{
            totalSeconds === null
              ? "时长暂无数据"
              : `累计 ${numeric(totalSeconds / 3600, 1)} 小时`
          }}</span
        >
      </div>
      <TooltipRoot v-slot="{ payload }">
        <div
          ref="plot"
          class="heatmap-plot"
          role="region"
          :aria-label="year === null ? '近一年运动日历' : `${year} 年运动日历`"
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
                  :data-race="day.raceCount > 0"
                  :data-future="day.date > today"
                  :disabled="!day.count || day.date > today"
                  :aria-label="description(day)"
                  :payload="description(day)"
                  :delay="100"
                  :tabindex="day.date === (focusDate || defaultFocus) ? 0 : -1"
                  @focus="focusDate = day.date"
                  @keydown="moveFocus($event, index)"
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
      <div class="heatmap-race-legend"><i aria-hidden="true" />比赛</div>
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
.heatmap-race-legend {
  display: flex;
  align-items: center;
  flex-shrink: 0;
  gap: 5px;
  margin: 16px 24px 8px;
  color: var(--text-2);
  font-size: 10px;
  line-height: 12px;
}
.heatmap-race-legend i {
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
  display: block;
  width: 11px;
  height: 11px;
  min-width: 0;
  padding: 0;
  border: 0;
  border-radius: 1px;
  background: var(--background-2);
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
</style>
