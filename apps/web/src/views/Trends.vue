<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { Button } from "base-ui-vue";
import { api } from "../api";
import { useToasts } from "../stores/toasts";
import MetricChart from "../components/MetricChart.vue";
import { numeric } from "../lib/format";
import type { ChartRange, ChartSeries } from "../lib/chart-ranges";
import { usePageRefresh } from "../composables/page-refresh";
type TrendChart = {
  title: string;
  key: string;
  unit: string;
  color: string;
  range?: { name: string; low: string; high: string };
  secondary?: { name: string; key: string; color: string };
  rangeOnly?: boolean;
  min?: number;
  max?: number;
  scale?: boolean;
  connectNulls?: boolean;
};
const route = useRoute();
const toasts = useToasts();
const training = computed(() => route.path === "/dashboard/training");
const end = ref(new Date().toLocaleDateString("en-CA"));
const start = ref(
  new Date(Date.now() - 29 * 86400_000).toLocaleDateString("en-CA"),
);
const items = ref<Record<string, unknown>[]>([]);
const latestVo2max = ref<{ value: number; date: string } | null>(null);
const latestReadiness = ref<{ value: number; date: string } | null>(null);
const latestTrainingLoad = ref<{ value: number; date: string } | null>(null);
const loading = ref(false);
const charts = computed<TrendChart[]>(() =>
  training.value
    ? [
        {
          title: "VO₂ Max",
          key: "vo2max",
          unit: "ml/kg/min",
          color: "--primary-500",
          scale: true,
          connectNulls: true,
        },
        {
          title: "训练准备度",
          key: "readiness",
          unit: "",
          color: "--accent-cold-400",
        },
        {
          title: "训练负荷",
          key: "training_load",
          unit: "",
          color: "--accent-warm-400",
          range: {
            name: "最佳范围",
            low: "training_load_optimal_low",
            high: "training_load_optimal_high",
          },
        },
      ]
    : [
        { title: "步数", key: "steps", unit: "步", color: "--primary-500" },
        {
          title: "静息心率",
          key: "resting_hr",
          unit: "bpm",
          color: "--accent-warm-400",
        },
        {
          title: "睡眠",
          key: "sleep_seconds",
          unit: "小时",
          color: "--accent-cold-400",
        },
        {
          title: "HRV",
          key: "hrv",
          unit: "ms",
          color: "--primary-600",
          secondary: {
            name: "7 天平均",
            key: "hrv_weekly_avg",
            color: "--accent-cold-400",
          },
          range: {
            name: "最佳范围",
            low: "hrv_baseline_low",
            high: "hrv_baseline_high",
          },
        },
        {
          title: "压力",
          key: "stress",
          unit: "",
          color: "--accent-warm-500",
          range: { name: "每日范围", low: "stress_min", high: "stress_max" },
          min: 0,
          max: 100,
        },
        {
          title: "身体电量",
          key: "body_battery",
          unit: "",
          color: "--accent-cold-500",
          range: {
            name: "每日范围",
            low: "body_battery_min",
            high: "body_battery_max",
          },
          rangeOnly: true,
          min: 0,
          max: 100,
        },
      ],
);
const labels = computed(() =>
  items.value.map((row) => String(row.local_date).slice(5)),
);
function value(row: Record<string, unknown> | undefined, key: string) {
  const number = row?.[key];
  return typeof number === "number" && Number.isFinite(number)
    ? number / (key === "sleep_seconds" ? 3600 : 1)
    : null;
}
function latestValue(key: string) {
  if (key === "vo2max") return latestVo2max.value?.value;
  if (key === "readiness") return latestReadiness.value?.value;
  if (key === "training_load") return latestTrainingLoad.value?.value;
  return value(items.value.at(-1), key);
}
function series(chart: TrendChart): ChartSeries[] {
  if (chart.rangeOnly) return [];
  const result: ChartSeries[] = [
    {
      name:
        chart.key === "hrv"
          ? "当天值"
          : chart.key === "stress"
            ? "平均压力"
            : chart.title,
      color: chart.color,
      data: items.value.map((row) => value(row, chart.key)),
    },
  ];
  if (chart.secondary) {
    const secondary = chart.secondary;
    result.push({
      name: secondary.name,
      color: secondary.color,
      dashed: true,
      data: items.value.map((row) => value(row, secondary.key)),
    });
  }
  return result;
}
function ranges(chart: TrendChart): ChartRange[] {
  const range = chart.range;
  return range
    ? [
        {
          name: range.name,
          kind:
            chart.key === "hrv" || chart.key === "training_load"
              ? "band"
              : "bar",
          color:
            chart.key === "hrv" || chart.key === "training_load"
              ? "--success"
              : chart.color,
          low: items.value.map((row) => value(row, range.low)),
          high: items.value.map((row) => value(row, range.high)),
        },
      ]
    : [];
}
function rangeLabel(
  row: Record<string, unknown> | undefined,
  chart: TrendChart,
) {
  if (!chart.range) return "—";
  return `${numeric(value(row, chart.range.low))}–${numeric(value(row, chart.range.high))}`;
}
async function load() {
  loading.value = true;
  try {
    const result = await api<{
      items: Record<string, unknown>[];
      latestVo2max?: { value: number; date: string } | null;
      latestReadiness?: { value: number; date: string } | null;
      latestTrainingLoad?: { value: number; date: string } | null;
    }>(
      `/api/v1/${training.value ? "training" : "health"}?${new URLSearchParams({ start: start.value, end: end.value })}`,
    );
    items.value = result.items;
    latestVo2max.value = result.latestVo2max ?? null;
    latestReadiness.value = result.latestReadiness ?? null;
    latestTrainingLoad.value = result.latestTrainingLoad ?? null;
  } catch (e) {
    toasts.add(e instanceof Error ? e.message : "加载失败", "error");
  } finally {
    loading.value = false;
  }
}
usePageRefresh(load, () => loading.value);
onMounted(load);
watch(training, load);
</script>
<template>
  <div class="page-heading">
    <div>
      <span class="eyebrow">{{
        training ? "FIND YOUR RHYTHM" : "LISTEN TO YOUR BODY"
      }}</span>
      <h1>
        {{ training ? "训练状态" : "健康趋势" }}<span class="warm-dot">。</span>
      </h1>
    </div>
  </div>
  <form class="filter-bar" @submit.prevent="load">
    <input v-model="start" type="date" aria-label="开始日期" required /><span
      >—</span
    ><input v-model="end" type="date" aria-label="结束日期" required /><Button
      type="submit"
      class="button secondary"
      :disabled="loading"
      >{{ loading ? "读取中…" : "查看" }}</Button
    >
  </form>
  <div class="trend-grid">
    <section v-for="chart in charts" :key="chart.key" class="panel">
      <div class="panel-heading">
        <h2>{{ chart.title }}</h2>
        <strong>
          {{
            chart.range && chart.range.name === "每日范围"
              ? rangeLabel(items.at(-1), chart)
              : numeric(latestValue(chart.key), 1)
          }}
          <small class="muted-label">{{ chart.unit }}</small></strong
        >
      </div>
      <MetricChart
        :labels="labels"
        :series="series(chart)"
        :ranges="ranges(chart)"
        :title="chart.title"
        :empty-text="
          chart.key === 'vo2max' && latestVo2max
            ? '所选日期内暂无新记录'
            : undefined
        "
        :unit="chart.unit"
        :min="chart.min"
        :max="chart.max"
        :scale="chart.scale"
        :connect-nulls="chart.connectNulls"
      />
      <p
        v-if="chart.key === 'vo2max' && latestVo2max"
        class="chart-description"
      >
        最近记录：{{ latestVo2max.date }}
      </p>
      <p v-if="chart.range" class="chart-description">
        <template v-if="chart.key === 'hrv'">
          当天 {{ numeric(value(items.at(-1), "hrv"), 1) }} ms · 7 天平均
          {{ numeric(value(items.at(-1), "hrv_weekly_avg"), 1) }} ms · 最佳范围
          {{ rangeLabel(items.at(-1), chart) }} ms（个人基准）
        </template>
        <template v-else-if="chart.key === 'training_load'">
          最佳范围 {{ rangeLabel(items.at(-1), chart) }}
        </template>
        <template v-else>
          每日最低–最高值<span v-if="chart.key === 'stress'"
            >，实线为平均压力</span
          >
        </template>
      </p>
    </section>
  </div>
</template>
<style scoped>
.chart-description {
  padding: 0 20px 18px;
  color: var(--text-2);
  font-size: 11px;
  line-height: 1.8;
}
</style>
