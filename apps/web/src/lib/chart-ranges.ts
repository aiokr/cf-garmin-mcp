import type { BarSeriesOption, LineSeriesOption } from "echarts/charts";

export type ChartSeries = {
  name: string;
  data: (number | null)[];
  color: string;
  dashed?: boolean;
};
export type ChartRange = {
  name: string;
  low: (number | null)[];
  high: (number | null)[];
  color: string;
  kind?: "band" | "bar";
};

export function rangeAt(range: ChartRange, index: number) {
  const low = range.low[index];
  const high = range.high[index];
  return typeof low === "number" &&
    Number.isFinite(low) &&
    typeof high === "number" &&
    Number.isFinite(high) &&
    low <= high
    ? ([low, high] as const)
    : null;
}

export function rangeSeries(
  range: ChartRange,
  index: number,
  color: string,
): (LineSeriesOption | BarSeriesOption)[] {
  const values = range.low.map((_, i) => rangeAt(range, i));
  // A lone baseline day has no area to fill, so render its bounds as a bar.
  if (
    range.kind === "bar" ||
    values.filter((value) => value !== null).length === 1
  ) {
    const shared = {
      type: "bar" as const,
      stack: `range-${index}`,
      stackStrategy: "all" as const,
      barMaxWidth: 14,
      emphasis: { disabled: true },
      z: 1,
    };
    return [
      {
        ...shared,
        name: `${range.name}下界`,
        data: values.map((value) => value?.[0] ?? null),
        itemStyle: { color: "transparent" },
        tooltip: { show: false },
      },
      {
        ...shared,
        name: range.name,
        data: values.map((value) => (value ? value[1] - value[0] : null)),
        barMinHeight: 2,
        itemStyle: { color, opacity: 0.55, borderRadius: 4 },
      },
    ];
  }
  const shared = {
    type: "line" as const,
    stack: `range-${index}`,
    stackStrategy: "all" as const,
    // Keep missing days as gaps instead of joining across them.
    connectNulls: false,
    symbol: "none",
    lineStyle: { opacity: 0 },
    emphasis: { disabled: true },
    color,
    z: 1,
  };
  return [
    {
      ...shared,
      name: `${range.name}下界`,
      data: values.map((value) => value?.[0] ?? null),
      areaStyle: { opacity: 0 },
      tooltip: { show: false },
    },
    {
      ...shared,
      name: range.name,
      data: values.map((value) => (value ? value[1] - value[0] : null)),
      areaStyle: { color, opacity: 0.22 },
      lineStyle: { color, width: 1, opacity: 0.65 },
    },
  ];
}

export function chartTooltip(
  label: string,
  index: number,
  series: ChartSeries[],
  ranges: ChartRange[],
  unit = "",
) {
  return [
    label,
    ...series.map(
      (item) =>
        `${item.name}：${item.data[index] == null ? "—" : `${item.data[index]}${unit}`}`,
    ),
    ...ranges.map((range) => {
      const value = rangeAt(range, index);
      return `${range.name}：${value ? `${value[0]}–${value[1]}${unit}` : "—"}`;
    }),
  ].join("\n");
}
