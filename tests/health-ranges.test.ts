import { describe, expect, it } from "vitest";
import {
  mapHealth,
  mapStress,
  mapTraining,
} from "../apps/worker/src/providers/garmin/mapper";
import {
  chartTooltip,
  rangeAt,
  rangeSeries,
  type ChartRange,
} from "../apps/web/src/lib/chart-ranges";

describe("health ranges", () => {
  it("uses the optimal bounds for the same acute or legacy load model, preserving zero", () => {
    const map = (device: Record<string, unknown>) =>
      mapTraining(
        {
          mostRecentTrainingStatus: { latestTrainingStatusData: { device } },
        },
        null,
        null,
      );
    expect(
      map({
        weeklyTrainingLoad: 300,
        loadTunnelMin: 200,
        loadTunnelMax: 400,
        acuteTrainingLoadDTO: {
          dailyTrainingLoadAcute: 120,
          minTrainingLoadChronic: 80,
          maxTrainingLoadChronic: 180,
        },
      }),
    ).toMatchObject({
      training_load: 120,
      training_load_optimal_low: 80,
      training_load_optimal_high: 180,
    });
    expect(
      map({ weeklyTrainingLoad: 300, loadTunnelMin: 200, loadTunnelMax: 400 }),
    ).toMatchObject({
      training_load: 300,
      training_load_optimal_low: 200,
      training_load_optimal_high: 400,
    });
    expect(
      map({
        loadTunnelMin: 200,
        loadTunnelMax: 400,
        acuteTrainingLoadDTO: { dailyTrainingLoadAcute: 0 },
      }),
    ).toMatchObject({
      training_load: 0,
      training_load_optimal_low: null,
      training_load_optimal_high: null,
    });
    expect(
      map({
        acuteTrainingLoadDTO: {
          dailyTrainingLoadAcute: 120,
          minTrainingLoadChronic: -1,
          maxTrainingLoadChronic: "180",
        },
      }),
    ).toMatchObject({
      training_load: 120,
      training_load_optimal_low: null,
      training_load_optimal_high: null,
    });
  });
  it("rejects stress sentinel values and out-of-scale samples, retaining true zeroes", () => {
    expect(
      mapStress({
        stressValuesArray: [
          [1, -1],
          [2, -2],
          [3, 0],
          [4, 100],
          [5, 101],
          [6, null],
          [7, "42"],
        ],
      }),
    ).toEqual({ stress_min: 0, stress_max: 100 });
    expect(
      mapStress({ stressValuesArray: [[1, -1]], maxStressLevel: -1 }),
    ).toEqual({ stress_min: null, stress_max: null });
  });
  it("retains missing HRV bounds instead of inventing a baseline or rolling average", () => {
    expect(
      mapHealth({ bodyBatteryHighestValue: 80 }, null, {
        hrvSummary: { lastNightAvg: 55 },
      }),
    ).toMatchObject({
      body_battery_min: null,
      body_battery_max: 80,
      hrv: 55,
      hrv_weekly_avg: null,
      hrv_baseline_low: null,
      hrv_baseline_high: null,
    });
  });
  it("renders true lower/upper ranges, gaps and tooltips rather than stacked deltas", () => {
    const range: ChartRange = {
      name: "最佳范围",
      low: [40, null, 50, 0, 60],
      high: [65, 70, 45, 0, null],
      color: "--success",
    };
    expect(rangeAt(range, 0)).toEqual([40, 65]);
    expect(rangeAt(range, 2)).toBeNull();
    const [base, band] = rangeSeries(range, 0, "green");
    expect(base.data).toEqual([40, null, null, 0, null]);
    expect(band.data).toEqual([25, null, null, 0, null]);
    expect(band).toMatchObject({ connectNulls: false });
    expect(
      chartTooltip(
        "11-29",
        0,
        [
          { name: "当天值", data: [52], color: "blue" },
          { name: "7 天平均", data: [49], color: "purple" },
        ],
        [range],
        "ms",
      ),
    ).toBe("11-29\n当天值：52ms\n7 天平均：49ms\n最佳范围：40–65ms");
    expect(chartTooltip("11-30", 1, [], [range], "ms")).toBe(
      "11-30\n最佳范围：—",
    );
  });
  it("keeps single-day ranges visible and starts range bars at the lower bound", () => {
    const range: ChartRange = {
      name: "每日范围",
      low: [5],
      high: [80],
      color: "purple",
      kind: "bar",
    };
    const [base, band] = rangeSeries(range, 0, "purple");
    expect(base).toMatchObject({
      type: "bar",
      data: [5],
      itemStyle: { color: "transparent" },
    });
    expect(band).toMatchObject({ type: "bar", data: [75], barMinHeight: 2 });
    expect(chartTooltip("11-29", 0, [], [range])).toBe("11-29\n每日范围：5–80");
    expect(
      rangeSeries({ ...range, kind: "band" }, 0, "green")[1],
    ).toMatchObject({ type: "bar", data: [75] });
  });
});
