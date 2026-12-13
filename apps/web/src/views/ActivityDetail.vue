<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  onMounted,
  onBeforeUnmount,
  ref,
} from "vue";
import { useRoute } from "vue-router";
import { api } from "../api";
import { useToasts } from "../stores/toasts";
import type {
  ActivitySummary,
  ActivityWeather,
  TrackDisplay,
  LngLat,
} from "../../../../packages/shared/src";
import Icon from "../components/Icon.vue";
import MetricChart from "../components/MetricChart.vue";
import MapAttribution from "../components/MapAttribution.vue";
import { duration, numeric, sportName, pace } from "../lib/format";
import { usePageRefresh } from "../composables/page-refresh";
const TrackMap = defineAsyncComponent(
  () => import("../components/TrackMap.vue"),
);
const route = useRoute();
const toasts = useToasts();
const loading = ref(false);
const activity = ref<
  | (ActivitySummary & {
      files: { id: string; status: string; format: string }[];
      weather: ActivityWeather | null;
    })
  | null
>(null);
const weatherObservedAt = computed(() => {
  const value = activity.value?.weather?.observed_at;
  if (!value || !Number.isFinite(Date.parse(value))) return "";
  return new Date(value).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
  });
});
const details = ref<{
  samples: Record<string, unknown>[];
  laps: Record<string, unknown>[];
  sampleCount: number;
} | null>(null);
const segments = ref<LngLat[][]>([]);
const controller = new AbortController();
onBeforeUnmount(() => {
  controller.abort();
  segments.value = [];
});
const mapVisible = ref(false),
  tileUrl = ref(""),
  mapLoading = ref(false);
const mapMessage = ref("读取轨迹中…");
const mapSource = ref<TrackDisplay["source"]>(null);
const labels = computed(
  () =>
    details.value?.samples.map((row) =>
      new Date(String(row.timestamp)).toLocaleTimeString("zh-CN", {
        hour: "2-digit",
        minute: "2-digit",
      }),
    ) || [],
);
const series = (key: string, name: string, color: string) => [
  {
    name,
    color,
    data:
      details.value?.samples.map((row) =>
        typeof row[key] === "number" ? (row[key] as number) : null,
      ) || [],
  },
];
async function load() {
  loading.value = true;
  try {
    const current = await api<
      ActivitySummary & {
        files: { id: string; status: string; format: string }[];
        weather: ActivityWeather | null;
      }
    >(`/api/v1/activities/${encodeURIComponent(String(route.params.id))}`, {
      signal: controller.signal,
    });
    if (controller.signal.aborted) return;
    activity.value = current;
    // Show the map immediately; chart parsing must not delay the route request.
    await Promise.all([
      showMap(),
      (async () => {
        if (!current.files.some((file) => file.status === "ready")) return;
        try {
          const result = await api<NonNullable<typeof details.value>>(
            `/api/v1/activities/${encodeURIComponent(String(route.params.id))}/details`,
            { signal: controller.signal },
          );
          if (!controller.signal.aborted) details.value = result;
        } catch (error) {
          if (!controller.signal.aborted)
            toasts.add(
              error instanceof Error ? error.message : "曲线不可用",
              "error",
            );
        }
      })(),
    ]);
  } catch (error) {
    if (!controller.signal.aborted)
      toasts.add(error instanceof Error ? error.message : "加载失败", "error");
  } finally {
    loading.value = false;
  }
}
async function showMap() {
  if (mapLoading.value) return;
  mapLoading.value = true;
  mapMessage.value = "读取轨迹中…";
  try {
    const id = encodeURIComponent(String(route.params.id));
    const track = await api<TrackDisplay>(
      `/api/v1/activities/${id}/track/load`,
      { method: "POST", signal: controller.signal },
    );
    if (controller.signal.aborted) return;
    mapSource.value = track.source;
    if (track.segments.some((segment) => segment.length >= 2)) {
      const settings = await api<{ mapTileUrl: string }>("/api/v1/settings", {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      segments.value = track.segments;
      tileUrl.value = settings.mapTileUrl;
      mapVisible.value = true;
    } else {
      mapMessage.value =
        track.status === "not_archived"
          ? "暂无轨迹"
          : "本次运动无可绘制 GPS 轨迹";
    }
  } catch (error) {
    if (!controller.signal.aborted)
      mapMessage.value =
        error instanceof Error ? error.message : "轨迹读取失败，请重试";
  } finally {
    mapLoading.value = false;
  }
}
usePageRefresh(load, () => loading.value || mapLoading.value);
onMounted(load);
</script>
<template>
  <RouterLink class="text-link back-link" to="/dashboard/activities"
    ><Icon name="previous" :size="16" />运动记录</RouterLink
  >
  <template v-if="activity"
    ><div class="page-heading">
      <div>
        <span class="eyebrow">{{ sportName(activity.sport_type) }}</span>
        <h1>{{ activity.name }}</h1>
        <p>
          {{ activity.local_date }} ·
          {{ new Date(activity.start_time_utc).toLocaleTimeString("zh-CN") }}
        </p>
      </div>
      <div class="heading-actions">
        <a
          :href="`/api/v1/activities/${activity.id}/thumbnail.svg`"
          class="button secondary"
          :download="`activity-${activity.id}.svg`"
        >
          <Icon name="download" :size="16" />SVG
        </a>
        <a
          v-for="file in activity.files.filter(
            (file) => file.status === 'ready',
          )"
          :key="file.id"
          class="button secondary"
          :href="`/api/v1/activities/${activity.id}/files/${file.id}`"
          download
          ><Icon name="download" :size="16" />{{ file.format.toUpperCase() }}</a
        >
      </div>
    </div>
    <div class="detail-metrics">
      <article
        v-for="metric in [
          {
            label: '距离',
            value: numeric(
              activity.distance_m == null ? null : activity.distance_m / 1000,
              2,
            ),
            unit: 'km',
          },
          { label: '时长', value: duration(activity.duration_s), unit: '' },
          { label: '配速', value: pace(activity.avg_speed_mps), unit: '/km' },
          { label: '平均心率', value: numeric(activity.avg_hr), unit: 'bpm' },
          {
            label: '爬升',
            value: numeric(activity.elevation_gain_m),
            unit: 'm',
          },
          {
            label: '平均功率',
            value: numeric(activity.avg_power_w),
            unit: 'W',
          },
        ]"
        :key="metric.label"
        class="metric-card"
      >
        <span class="muted-label">{{ metric.label }}</span>
        <div class="detail-value">
          {{ metric.value }} <small>{{ metric.unit }}</small>
        </div>
      </article>
    </div>
    <section
      v-if="activity.weather"
      class="panel settings-panel weather-panel"
      aria-labelledby="weather-heading"
    >
      <div class="panel-heading"><h2 id="weather-heading">训练天气</h2></div>
      <p
        v-if="activity.weather.source === 'qweather_now'"
        class="weather-empty"
        role="status"
      >
        尚未匹配到训练开始时段的天气
      </p>
      <template v-else-if="activity.weather.status === 'ready'">
        <div class="weather-content">
          <div class="weather-summary">
            <span class="weather-condition">{{
              activity.weather.weather_text || "天气未知"
            }}</span>
            <p class="weather-temperature">
              {{ numeric(activity.weather.temperature_c, 1) }}<span>°C</span>
            </p>
          </div>
          <dl class="weather-metrics">
            <div>
              <dt>湿度</dt>
              <dd>
                {{ numeric(activity.weather.humidity_pct) }}<span>%</span>
              </dd>
            </div>
            <div>
              <dt>风向</dt>
              <dd>{{ activity.weather.wind_direction || "—" }}</dd>
            </div>
            <div>
              <dt>风力</dt>
              <dd>{{ activity.weather.wind_scale || "—" }}<span>级</span></dd>
              <p
                v-if="activity.weather.wind_speed_kmh !== null"
                class="weather-wind-speed"
              >
                {{ numeric(activity.weather.wind_speed_kmh, 1) }} km/h
              </p>
            </div>
          </dl>
        </div>
        <footer class="weather-footer">
          <span
            >来源：<a
              href="https://www.qweather.com/"
              target="_blank"
              rel="noopener noreferrer"
              >和风天气</a
            ></span
          >
          <span v-if="weatherObservedAt"
            >天气时刻
            <time :datetime="activity.weather.observed_at || undefined">{{
              weatherObservedAt
            }}</time></span
          >
          <span v-if="activity.weather.source === 'qweather_snapshot'"
            >训练开始附近的整点实况</span
          >
          <span v-else-if="activity.weather.source === 'qweather_hourly'"
            >训练开始时段的逐小时预报</span
          >
          <span v-else>训练开始时段的历史天气</span>
        </footer>
      </template>
      <p v-else class="weather-empty" role="status">
        {{
          activity.weather.status === "pending"
            ? activity.weather.error_code === "WEATHER_HOUR_NOT_CACHED"
              ? "暂无训练开始附近的整点实况，次日将匹配历史天气"
              : "尚未获取训练天气"
            : activity.weather.status === "no_location"
              ? "活动缺少地点，无法匹配天气"
              : activity.weather.status === "out_of_range"
                ? "超出最近 10 天的历史天气范围"
                : "天气获取失败，后续同步将重试"
        }}
        <span
          v-if="activity.weather.status === 'error'"
          class="weather-error-code"
          >{{ activity.weather.error_code }}</span
        >
      </p>
    </section>
    <section class="panel settings-panel">
      <div class="panel-heading">
        <h2>轨迹</h2>
        <MapAttribution v-if="mapVisible" :source="mapSource" />
      </div>
      <TrackMap v-if="mapVisible" :segments="segments" :tile-url="tileUrl" />
      <p v-else class="chart-empty" role="status">{{ mapMessage }}</p>
    </section>
    <div class="trend-grid">
      <section class="panel">
        <div class="panel-heading"><h2>心率</h2></div>
        <MetricChart
          :labels="labels"
          :series="series('hr_bpm', '心率', '--accent-warm-400')"
          title="活动心率"
          unit="bpm"
        />
      </section>
      <section class="panel">
        <div class="panel-heading"><h2>速度</h2></div>
        <MetricChart
          :labels="labels"
          :series="series('speed_mps', '速度', '--primary-500')"
          title="活动速度"
          unit="m/s"
        />
      </section>
      <section class="panel">
        <div class="panel-heading"><h2>海拔</h2></div>
        <MetricChart
          :labels="labels"
          :series="series('elevation_m', '海拔', '--accent-cold-400')"
          title="活动海拔"
          unit="m"
        />
      </section>
      <section class="panel">
        <div class="panel-heading"><h2>功率</h2></div>
        <MetricChart
          :labels="labels"
          :series="series('power_w', '功率', '--primary-600')"
          title="活动功率"
          unit="W"
        />
      </section>
    </div>
    <section class="panel recent-panel">
      <div class="panel-heading"><h2>分段</h2></div>
      <div v-if="details?.laps.length" class="table-scroll">
        <table class="activity-table">
          <thead>
            <tr>
              <th>分段</th>
              <th>距离</th>
              <th>时长</th>
              <th>配速</th>
              <th>平均心率</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="lap in details.laps" :key="String(lap.index)">
              <td>{{ lap.index }}</td>
              <td>
                {{
                  numeric(
                    lap.distance_m == null
                      ? null
                      : Number(lap.distance_m) / 1000,
                    2,
                  )
                }}
                km
              </td>
              <td>{{ duration(lap.duration_s as number | null) }}</td>
              <td>{{ pace(lap.avg_speed_mps as number | null) }}</td>
              <td>{{ numeric(lap.avg_hr) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else class="chart-empty">暂无分段</p>
    </section>
  </template>
</template>
<style scoped>
.back-link {
  color: var(--text-1);
  font-size: 14px;
  font-weight: 500;
}
.button {
  height: 36px;
  min-height: 36px;
  padding-block: 0;
}
.weather-panel {
  padding: 20px 24px;
}
.weather-panel > .panel-heading {
  padding: 0;
}
.weather-content {
  display: grid;
  grid-template-columns: minmax(140px, 1fr) minmax(0, 2fr);
  align-items: center;
  gap: 24px;
  padding-block: 24px 20px;
}
.weather-condition {
  color: var(--text-2);
  font-size: 13px;
}
.weather-temperature {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin-top: 4px;
  font-size: 34px;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}
.weather-temperature > span {
  color: var(--text-2);
  font-size: 16px;
}
.weather-metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  align-items: start;
  gap: 20px;
  margin: 0;
}
.weather-metrics dt {
  color: var(--text-2);
  font-size: 11px;
}
.weather-metrics dd {
  margin: 8px 0 0;
  font-size: 17px;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
}
.weather-metrics dd > span {
  margin-left: 4px;
  color: var(--text-2);
  font-size: 12px;
}
.weather-wind-speed {
  margin-top: 4px;
  color: var(--text-2);
  font-size: 11px;
}
.weather-footer {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 20px;
  border-top: 1px solid var(--border-1);
  padding-top: 14px;
  color: var(--text-2);
  font-size: 11px;
  line-height: 1.7;
}
.weather-footer a:hover {
  text-decoration: underline;
}
.weather-empty {
  margin-top: 18px;
  color: var(--text-2);
  font-size: 13px;
  line-height: 1.7;
}
.weather-error-code {
  display: block;
  margin-top: 4px;
  font-size: 11px;
  overflow-wrap: anywhere;
}
@media (max-width: 640px) {
  .weather-panel {
    padding: 18px;
  }
  .weather-content {
    grid-template-columns: minmax(0, 1fr);
    gap: 22px;
    padding-block: 20px;
  }
  .weather-summary {
    display: flex;
    align-items: baseline;
    gap: 14px;
  }
  .weather-temperature {
    margin-top: 0;
    font-size: 30px;
  }
  .weather-metrics {
    gap: 12px;
  }
  .weather-metrics dd {
    font-size: 16px;
  }
  .weather-footer {
    flex-direction: column;
  }
}
</style>
