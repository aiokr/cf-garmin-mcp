<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from "vue";
import { init, use, type ECharts } from "echarts/core";
import { LineChart, BarChart } from "echarts/charts";
import {
  GridComponent,
  TooltipComponent,
  LegendComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import {
  chartTooltip,
  rangeAt,
  rangeSeries,
  type ChartSeries,
  type ChartRange,
} from "../lib/chart-ranges";
use([
  LineChart,
  BarChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  CanvasRenderer,
]);
const props = defineProps<{
  labels: string[];
  series: ChartSeries[];
  ranges?: ChartRange[];
  title: string;
  emptyText?: string;
  unit?: string;
  kind?: "line" | "bar";
  min?: number;
  max?: number;
  scale?: boolean;
  connectNulls?: boolean;
}>();
const element = ref<HTMLElement | null>(null);
let chart: ECharts | undefined;
let resize: ResizeObserver;
let theme: MutationObserver;
const hasData = computed(
  () =>
    props.series.some((series) =>
      series.data.some((value) => value !== null),
    ) ||
    props.ranges?.some((range) => range.low.some((_, i) => rangeAt(range, i))),
);
function render() {
  if (!element.value || !hasData.value) {
    chart?.dispose();
    chart = undefined;
    return;
  }
  chart ||= init(element.value);
  const style = getComputedStyle(document.documentElement);
  const hasLegend = props.series.length + (props.ranges?.length || 0) > 1;
  chart.setOption(
    {
      animation: !matchMedia("(prefers-reduced-motion: reduce)").matches,
      color: props.series.map((series) =>
        style.getPropertyValue(series.color).trim(),
      ),
      textStyle: {
        fontFamily: "system-ui",
        color: style.getPropertyValue("--text-2").trim(),
      },
      grid: { top: hasLegend ? 52 : 36, left: 45, right: 20, bottom: 34 },
      tooltip: {
        borderRadius: 4,
        trigger: "axis",
        renderMode: "richText",
        formatter: (params: unknown) => {
          const point = (Array.isArray(params) ? params[0] : params) as
            { dataIndex?: number } | undefined;
          const index = point?.dataIndex ?? 0;
          return chartTooltip(
            props.labels[index],
            index,
            props.series,
            props.ranges || [],
            props.unit,
          );
        },
      },
      legend: {
        show: hasLegend,
        data: [
          ...props.series.map((item) => item.name),
          ...(props.ranges || []).map((item) => item.name),
        ],
        // Keep all range layers visible together.
        selectedMode: false,
        top: 0,
        textStyle: { color: style.getPropertyValue("--text-2").trim() },
      },
      xAxis: {
        type: "category",
        data: props.labels,
        axisLine: {
          lineStyle: { color: style.getPropertyValue("--border-1").trim() },
        },
        axisLabel: {
          color: style.getPropertyValue("--text-2").trim(),
          fontSize: 10,
        },
        axisTick: { show: false },
      },
      yAxis: {
        type: "value",
        min: props.min,
        max: props.max,
        scale: props.scale ?? !!props.ranges?.length,
        name: props.unit || "",
        splitLine: {
          lineStyle: {
            color: style.getPropertyValue("--border-1").trim(),
            type: "dashed",
          },
        },
        axisLabel: { fontSize: 10 },
      },
      series: [
        ...(props.ranges || []).flatMap((range, index) =>
          rangeSeries(range, index, style.getPropertyValue(range.color).trim()),
        ),
        ...props.series.map((series) => ({
          name: series.name,
          color: style.getPropertyValue(series.color).trim(),
          type: props.kind || "line",
          data: series.data,
          connectNulls: props.connectNulls ?? false,
          smooth: false,
          symbolSize: 5,
          lineStyle: { width: 2, type: series.dashed ? "dashed" : "solid" },
          z: 3,
          barMaxWidth: 22,
        })),
      ],
    },
    true,
  );
}
watch(
  () => [
    props.labels,
    props.series,
    props.ranges,
    props.min,
    props.max,
    props.scale,
    props.connectNulls,
    hasData.value,
  ],
  render,
  {
    deep: true,
    flush: "post",
  },
);
onMounted(() => {
  render();
  resize = new ResizeObserver(() => chart?.resize());
  if (element.value) resize.observe(element.value);
  theme = new MutationObserver(render);
  theme.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
});
onBeforeUnmount(() => {
  resize?.disconnect();
  theme?.disconnect();
  chart?.dispose();
});
</script>
<template>
  <div class="chart-wrap">
    <div
      v-show="hasData"
      ref="element"
      class="metric-chart"
      role="img"
      :aria-label="title"
    />
    <div v-if="!hasData" class="chart-empty">{{ emptyText || "暂无数据" }}</div>
    <!-- Clip a wrapper: tables can grow past sr-only's 1px height as rows load. -->
    <div v-if="hasData" class="sr-only">
      <table>
        <caption>
          {{
            title
          }}
        </caption>
        <thead>
          <tr>
            <th>日期</th>
            <th v-for="series in series" :key="series.name">
              {{ series.name }}
            </th>
            <template v-for="range in ranges" :key="range.name">
              <th>{{ range.name }}最低值</th>
              <th>{{ range.name }}最高值</th>
            </template>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(label, index) in labels" :key="index">
            <th>{{ label }}</th>
            <td v-for="series in series" :key="series.name">
              {{ series.data[index] ?? "无数据" }}
            </td>
            <template v-for="range in ranges" :key="range.name">
              <td>{{ rangeAt(range, index)?.[0] ?? "无数据" }}</td>
              <td>{{ rangeAt(range, index)?.[1] ?? "无数据" }}</td>
            </template>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
