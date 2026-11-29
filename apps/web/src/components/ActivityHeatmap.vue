<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Button } from "base-ui-vue";
import type {
  ActivityHeatmap,
  ActivityHeatmapDay,
} from "../../../../packages/shared/src";
import { api } from "../api";
import { activityCalendar, activityLevel } from "../lib/activity-heatmap";
import { duration, numeric } from "../lib/format";

const props = defineProps<{ today: string; refreshKey: number }>();
const year = ref(Number(props.today.slice(0, 4)));
const data = ref<ActivityHeatmap | null>(null);
const loading = ref(false);
const error = ref("");
const focusDate = ref("");
let requestId = 0;
const years = ref([year.value]);
const calendar = computed(() =>
  activityCalendar(year.value, data.value?.days || []),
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
const defaultFocus = computed(() =>
  today.value.startsWith(String(year.value))
    ? today.value
    : `${year.value}-12-31`,
);
function description(day: ActivityHeatmapDay) {
  if (day.date > today.value) return `${day.date} · 尚未到来`;
  if (!day.count) return `${day.date} · 无已同步运动记录`;
  return `${day.date} · ${day.count} 次运动 · ${duration(day.durationSeconds)} · ${numeric(day.distanceM === null ? null : day.distanceM / 1000, 2)} km`;
}
async function load() {
  const id = ++requestId;
  loading.value = true;
  error.value = "";
  focusDate.value = "";
  data.value = null;
  try {
    const result = await api<ActivityHeatmap>(
      `/api/v1/activities/heatmap?year=${year.value}`,
    );
    if (id !== requestId) return;
    data.value = result;
    years.value = result.years;
  } catch (e) {
    if (id === requestId)
      error.value = e instanceof Error ? e.message : "加载失败";
  } finally {
    if (id === requestId) loading.value = false;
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
watch(() => [year.value, props.refreshKey], load, { immediate: true });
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
          v-for="item in years"
          :key="item"
          type="button"
          class="heatmap-year"
          :aria-pressed="year === item"
          @click="year = item"
          >{{ item }}</Button
        >
      </div>
    </div>
    <p v-if="loading" class="heatmap-message" role="status">读取运动记录…</p>
    <div v-else-if="error" class="heatmap-message" role="alert">
      <p>{{ error }}</p>
      <Button class="button secondary" @click="load">重试</Button>
    </div>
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
      <div class="heatmap-plot" role="region" aria-label="全年运动日历">
        <div
          class="heatmap-calendar"
          :style="{ '--weeks': calendar.weekCount }"
        >
          <div class="heatmap-days">
            <template v-for="(day, index) in calendar.cells" :key="index">
              <button
                v-if="day"
                type="button"
                class="heatmap-cell"
                :data-date="day.date"
                :data-level="activityLevel(day)"
                :data-future="day.date > today"
                :disabled="day.date > today"
                :aria-label="description(day)"
                :title="description(day)"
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
    </template>
  </section>
</template>
<style scoped>
.activity-heatmap {
  min-width: 0;
}
.activity-heatmap h2 {
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  padding-top: 2px;
}
.heatmap-heading {
  align-items: flex-start;
}
.heatmap-years {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
  min-width: 0;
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
  margin: 18px 23px;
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
  margin: 0 23px 20px;
  padding: 4px 3px;
}
.heatmap-calendar {
  container-type: inline-size;
  width: 100%;
  max-width: calc(var(--weeks) * 14px - 3px);
}
.heatmap-days {
  display: grid;
  grid-auto-flow: column;
  grid-template-rows: repeat(7, auto);
  grid-template-columns: repeat(var(--weeks), minmax(0, 1fr));
  gap: calc(300cqi / (var(--weeks) * 14 - 3));
}
.heatmap-cell {
  display: block;
  width: 100%;
  min-width: 0;
  aspect-ratio: 1;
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
.heatmap-cell[data-future="true"] {
  opacity: 0.35;
  cursor: default;
}
.heatmap-padding {
  visibility: hidden;
}
.heatmap-message {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 16px;
  min-height: 230px;
  padding: 24px;
  color: var(--text-2);
  font-size: 12px;
}
</style>
