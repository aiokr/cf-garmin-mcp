<script setup lang="ts">
import { computed, ref, useId, watch } from "vue";
import { numeric, pace } from "../lib/format";

type Row = Record<string, unknown>;
const props = defineProps<{ samples: Row[]; laps: Row[] }>();
const distanceMode = ref(false);
const cadenceId = useId();
function cadenceColor(spm: number) {
  if (spm > 185) return "#d82dc1";
  if (spm >= 174) return "#3998f6";
  if (spm >= 163) return "#10a744";
  if (spm >= 151) return "#f87812";
  return "#e62828";
}
const metrics = [
  { key: "hr_bpm", name: "心率", unit: "bpm", color: "#eb4774", digits: 0 },
  { key: "speed_mps", name: "速度", unit: "m/s", color: "#259cd9", digits: 2 },
  { key: "elevation_m", name: "海拔", unit: "m", color: "#16a58c", digits: 1 },
  { key: "power_w", name: "功率", unit: "W", color: "#9065e8", digits: 0 },
  { key: "cadence", name: "踏频", unit: "spm", color: "#d8891a", digits: 1 },
  {
    key: "step_length_m",
    name: "步幅",
    unit: "m",
    color: "#5378dc",
    digits: 2,
  },
];
const time = (value: unknown) =>
  typeof value === "string" ? Date.parse(value) / 1000 : NaN;
const number = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;
function clock(value: number) {
  const s = Math.max(0, Math.round(value));
  const pad = (v: number) => String(v).padStart(2, "0");
  return (
    (s >= 3600 ? Math.floor(s / 3600) + ":" : "") +
    pad(Math.floor(s / 60) % 60) +
    ":" +
    pad(s % 60)
  );
}
const points = computed(() =>
  props.samples
    .map((row) => ({ t: time(row.timestamp), row }))
    .filter((p) => Number.isFinite(p.t))
    .sort((a, b) => a.t - b.t),
);
const start = computed(() => {
  const first = points.value[0]?.t ?? 0;
  const lapStart = time(props.laps[0]?.start_time);
  return Number.isFinite(lapStart) ? Math.min(first, lapStart) : first;
});
// FIT timer duration excludes pauses. Use recorded lap boundaries on the elapsed-time axis.
const intervals = computed(() => {
  let previous = start.value;
  return props.laps.flatMap((lap, i) => {
    const begin = time(lap.start_time);
    const from = Number.isFinite(begin) ? begin : previous;
    const end = time(lap.end_time);
    const next = time(props.laps[i + 1]?.start_time);
    const to =
      end > from
        ? end
        : next > from
          ? next
          : from + (number(lap.duration_s) ?? 0);
    if (to <= from) return [];
    previous = to;
    return [{ lap, from, to }];
  });
});
const span = computed(() =>
  Math.max(
    1,
    (points.value.at(-1)?.t ?? 0) - start.value,
    (intervals.value.at(-1)?.to ?? 0) - start.value,
  ),
);
// Interpolate only between measured distances. Keep stops flat and ignore GPS regressions.
const distanceAxis = computed(() => {
  const anchors = [{ t: start.value, d: 0 }];
  for (const { t, row } of points.value) {
    const d = number(row.distance_m);
    if (d === null || d < anchors.at(-1)!.d) continue;
    if (anchors.at(-1)!.t === t) anchors.pop();
    anchors.push({ t, d });
  }
  const last = anchors.at(-1)!;
  const lapTotal = intervals.value.reduce(
    (sum, { lap }) => sum + (number(lap.distance_m) ?? 0),
    0,
  );
  const total = last.d > 0 ? Math.max(last.d, lapTotal) : 0;
  if (total && last.t < start.value + span.value)
    anchors.push({ t: start.value + span.value, d: total });
  function at(t: number) {
    let lo = 0,
      hi = anchors.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (anchors[mid].t < t) lo = mid + 1;
      else hi = mid;
    }
    const right = anchors[lo],
      left = anchors[lo - 1];
    if (!left || t >= right.t) return right.d;
    return left.d + ((right.d - left.d) * (t - left.t)) / (right.t - left.t);
  }
  return { total, at };
});
const byDistance = computed(
  () => distanceMode.value && distanceAxis.value.total > 0,
);
const position = (t: number) =>
  100 *
  (byDistance.value
    ? distanceAxis.value.at(t) / distanceAxis.value.total
    : (t - start.value) / span.value);
const locations = computed(() => points.value.map((p) => position(p.t)));
const formatAxis = (fraction: number) =>
  byDistance.value
    ? numeric(
        (distanceAxis.value.total * fraction) / 1000,
        distanceAxis.value.total < 1000 ? 3 : 2,
      ) + " km"
    : clock(span.value * fraction);
const bands = computed(() =>
  intervals.value.map(({ lap, from, to }) => ({
    id: String(lap.index),
    left: position(from),
    width: position(to) - position(from),
    duration: clock(number(lap.duration_s) ?? to - from),
    pace: pace(number(lap.avg_speed_mps)),
    hr: numeric(lap.avg_hr),
  })),
);
const curves = computed(() =>
  metrics.map((metric) => {
    const values = points.value.map((p) => {
      const value = number(p.row[metric.key]);
      return metric.key === "cadence" && value !== null ? value * 2 : value;
    });
    const valid = values.filter((v): v is number => v !== null);
    const low = Math.min(...valid),
      high = Math.max(...valid);
    const y = (v: number) =>
      high === low ? 50 : 90 - (80 * (v - low)) / (high - low);
    let line = "",
      area = "",
      first = 0,
      last = 0,
      segment = "";
    // Close each filled section separately so missing measurements stay blank.
    function finish() {
      if (!segment) return;
      if (first === last) segment += "h0.8";
      line += segment;
      area += segment + "L" + last + " 100H" + first + "Z";
      segment = "";
    }
    values.forEach((v, i) => {
      if (v === null) {
        finish();
        return;
      }
      const x = Number((locations.value[i] * 10).toFixed(2));
      if (!segment) first = x;
      last = x;
      segment += (segment ? "L" : "M") + x + " " + y(v).toFixed(2);
    });
    finish();
    // Keep the fill and stroke in the same zone as the nearest sample.
    const stops: { offset: number; color: string }[] = [];
    if (metric.key === "cadence") {
      let previous = "";
      values.forEach((v, i) => {
        if (v === null) return;
        const color = cadenceColor(v);
        if (color === previous) return;
        const offset = previous
          ? (locations.value[i - 1] + locations.value[i]) / 200
          : 0;
        if (previous) stops.push({ offset, color: previous });
        stops.push({ offset, color });
        previous = color;
      });
    }
    const paint = stops.length ? `url(#${cadenceId})` : "currentColor";
    return { ...metric, line, area, low, high, y, values, stops, paint };
  }),
);
const index = ref<number | null>(null);
watch(points, () => (index.value = null));
const current = computed(() =>
  index.value === null ? null : points.value[index.value],
);
const x = computed(() => (current.value ? position(current.value.t) : 0));
const activeLap = computed(() =>
  current.value
    ? bands.value.find(
        (l, i) =>
          x.value >= l.left &&
          (x.value < l.left + l.width || i === bands.value.length - 1),
      )
    : null,
);
function select(event: PointerEvent) {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  const t = (100 * (event.clientX - rect.left)) / rect.width;
  const data = locations.value;
  let lo = 0,
    hi = data.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (data[mid] < t) lo = mid + 1;
    else hi = mid;
  }
  index.value = lo > 0 && t - data[lo - 1] < data[lo] - t ? lo - 1 : lo;
}
function step(delta: number) {
  index.value = Math.max(
    0,
    Math.min(points.value.length - 1, (index.value ?? 0) + delta),
  );
}
</script>
<template>
  <Teleport defer to="#route-header-actions">
    <div class="axis-switch" role="group" aria-label="曲线横轴">
      <button
        type="button"
        :aria-pressed="!byDistance"
        @click="distanceMode = false"
      >
        时长
      </button>
      <button
        type="button"
        :aria-pressed="byDistance"
        :disabled="!distanceAxis.total"
        @click="distanceMode = true"
      >
        里程
      </button>
    </div>
  </Teleport>
  <section v-if="points.length" class="panel timeline" aria-label="运动曲线">
    <div class="axis-labels">
      <div v-if="bands.length" class="lap-title">分段</div>
      <div v-for="curve in curves" :key="curve.key" class="scale">
        <small>{{ numeric(curve.high, curve.digits) }}</small>
        <strong :style="{ color: curve.color }">{{ curve.name }}</strong>
        <span>{{ curve.unit }}</span>
        <small>{{ numeric(curve.low, curve.digits) }}</small>
      </div>
    </div>
    <div
      class="plot"
      role="slider"
      tabindex="0"
      :aria-label="byDistance ? '运动里程' : '运动时间'"
      :aria-valuemin="0"
      :aria-valuemax="points.length - 1"
      :aria-valuenow="index ?? 0"
      :aria-valuetext="formatAxis(x / 100)"
      @pointermove="select"
      @pointerdown="select"
      @pointerleave="index = null"
      @pointercancel="index = null"
      @keydown.left.prevent="step(-1)"
      @keydown.right.prevent="step(1)"
      @keydown.esc="index = null"
      @blur="index = null"
    >
      <div v-if="bands.length" class="lap-strip">
        <div
          v-for="lap in bands"
          :key="lap.id"
          class="lap"
          :class="{ selected: activeLap === lap }"
          :style="{ left: lap.left + '%', width: lap.width + '%' }"
        >
          <b>{{ lap.id }}</b><span>{{ lap.duration }}</span
          ><span>{{ lap.pace }}/km</span><span>{{ lap.hr }} bpm</span>
        </div>
      </div>
      <div class="tracks">
        <div
          v-for="curve in curves"
          :key="curve.key"
          class="track"
          :style="{
            color:
              curve.key === 'cadence' &&
              index !== null &&
              curve.values[index] != null
                ? cadenceColor(curve.values[index]!)
                : curve.color,
          }"
        >
          <svg
            v-if="curve.line"
            viewBox="0 0 1000 100"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <defs v-if="curve.stops.length">
              <linearGradient
                :id="cadenceId"
                gradientUnits="userSpaceOnUse"
                x1="0"
                x2="1000"
                y1="0"
                y2="0"
              >
                <stop
                  v-for="(stop, i) in curve.stops"
                  :key="i"
                  :offset="stop.offset"
                  :stop-color="stop.color"
                />
              </linearGradient>
            </defs>
            <path :d="curve.area" :fill="curve.paint" opacity=".09" />
            <path
              :d="curve.line"
              :stroke="curve.paint"
              stroke-width="1.5"
              stroke-linejoin="round"
              stroke-linecap="round"
              vector-effect="non-scaling-stroke"
              fill="none"
            />
          </svg>
          <span v-else class="empty">暂无数据</span>
          <template v-if="index !== null">
            <i
              v-if="curve.values[index] != null"
              class="point"
              :style="{
                left: x + '%',
                top: curve.y(curve.values[index]!) + '%',
              }"
            ></i>
            <span
              class="reading"
              :class="{ flip: x > 50 }"
              :style="{ left: x + '%' }"
              >{{ numeric(curve.values[index], curve.digits) }}
              {{ curve.unit }}</span
            >
          </template>
        </div>
        <div
          v-for="lap in bands"
          :key="lap.id"
          class="boundary"
          :class="{ selected: activeLap === lap }"
          :style="{ left: lap.left + '%', width: lap.width + '%' }"
        ></div>
        <div v-if="current" class="cursor" :style="{ left: x + '%' }">
          <span :style="{ transform: 'translateX(-' + x + '%)' }"
            >{{ formatAxis(x / 100)
            }}<template v-if="activeLap">
              · 第{{ activeLap.id }}段</template
            ></span
          >
        </div>
      </div>
      <div class="ticks">
        <span
          v-for="i in 9"
          :key="i"
          :style="{
            left: (i - 1) * 12.5 + '%',
            transform: 'translateX(-' + (i - 1) * 12.5 + '%)',
          }"
          >{{ formatAxis((i - 1) / 8) }}</span
        >
      </div>
    </div>
  </section>
</template>
<style scoped>
.axis-switch {
  display: flex;
  gap: 2px;
  padding: 2px;
  border-radius: var(--radius);
  background: var(--background-2);
  border: 1px solid var(--border-1);
}
.axis-switch button {
  font-size: 12px;
  padding: 4px 10px;
  line-height: 18px;
  border: 0;
  box-shadow: none;
  background: transparent;
  color: var(--text-2);
  cursor: pointer;
}
.axis-switch button[aria-pressed="true"] {
  color: var(--primary-500);
  font-weight: 600;
}
.axis-switch button:disabled {
  opacity: 0.5;
  cursor: default;
}
.timeline {
  display: grid;
  grid-template-columns: 46px minmax(0, 1fr);
  padding: 14px 16px 10px 4px;
  margin-bottom: 24px;
  --height: 78px;
  --header: 76px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--text-2);
}
.plot {
  position: relative;
  cursor: crosshair;
  touch-action: pan-y;
  user-select: none;
  container-type: inline-size;
}
.scale,
.lap-title {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  justify-content: center;
  padding-right: 6px;
  line-height: 1.3;
}
.lap-strip,
.lap-title {
  height: var(--header);
  position: relative;
}
.lap-title,
.scale strong {
  font-size: 13px;
  font-weight: 600;
}
.lap {
  position: absolute;
  inset-block: 0;
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  overflow: hidden;
  border-left: 1px solid var(--border-1);
  background: var(--background-2);
  line-height: 16px;
}
.lap b {
  color: var(--text-1);
}
.lap span:nth-child(3) {
  color: #259cd9;
}
.lap span:nth-child(4) {
  color: #eb4774;
}
@container (width < 55px) {
  .lap span:nth-child(n + 3) {
    display: none;
  }
}
@container (width < 36px) {
  .lap span {
    display: none;
  }
}
@container (width < 18px) {
  .lap b {
    display: none;
  }
}
.scale,
.track {
  height: var(--height);
  position: relative;
  border-top: 1px solid var(--border-1);
}
.scale small {
  font-size: 10px;
  position: absolute;
  top: 4px;
}
.scale small:last-child {
  top: auto;
  bottom: 4px;
}
.tracks {
  position: relative;
  border-bottom: 1px solid var(--border-1);
}
.track svg {
  width: 100%;
  height: 100%;
  display: block;
}
.boundary,
.cursor {
  position: absolute;
  inset-block: 0;
  pointer-events: none;
  border-left: 1px solid var(--border-1);
}
.selected {
  background: color-mix(in srgb, var(--primary-500) 8%, transparent);
}
.cursor {
  z-index: 1;
  border-color: var(--text-1);
}
.cursor span,
.reading {
  position: absolute;
  z-index: 2;
  white-space: nowrap;
  border-radius: 5px;
  line-height: 20px;
  padding: 0 6px;
  font-weight: 600;
}
.cursor span {
  top: calc(100% + 4px);
  background: var(--text-1);
  color: var(--background-1);
}
.reading {
  top: 50%;
  transform: translate(9px, -50%);
  background: var(--background-1);
  box-shadow: 0 1px 6px #0002;
  border: 1px solid var(--border-1);
  font-size: 12px;
}
.reading.flip {
  transform: translate(calc(-100% - 9px), -50%);
}
.point {
  position: absolute;
  transform: translate(-50%, -50%);
  background: currentColor;
  border: 1.5px solid var(--background-1);
  width: 8px;
  height: 8px;
  border-radius: 50%;
  z-index: 2;
}
.empty {
  position: absolute;
  top: 45%;
  left: 50%;
  transform: translateX(-50%);
  color: var(--text-3);
}
.ticks {
  height: 29px;
  position: relative;
}
.ticks span {
  position: absolute;
  top: 7px;
}
@container (width < 640px) {
  .ticks span:nth-child(even) {
    display: none;
  }
}
@container (width < 350px) {
  .ticks span:not(:nth-child(4n + 1)) {
    display: none;
  }
}
@media (max-width: 600px) {
  .timeline {
    grid-template-columns: 42px minmax(0, 1fr);
    padding: 8px 10px 6px 2px;
    --height: 68px;
    --header: 56px;
  }
  .scale,
  .lap-title {
    padding-right: 6px;
  }
  .lap {
    line-height: 13px;
    font-size: 10px;
  }
}
</style>
