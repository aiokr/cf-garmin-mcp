<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  onMounted,
  onBeforeUnmount,
  ref,
  watch,
} from "vue";
import { Button } from "base-ui-vue";
import { api } from "../api";
import MapAttribution from "../components/MapAttribution.vue";
import { usePageRefresh } from "../composables/page-refresh";
import {
  decodeTrack,
  type TrackItem,
  type LngLat,
} from "../../../../packages/shared/src";
const TrackMap = defineAsyncComponent(
  () => import("../components/TrackMap.vue"),
);
const localDate = (date: Date) => date.toLocaleDateString("en-CA");
const start = ref(localDate(new Date(Date.now() - 29 * 86400000))),
  end = ref(localDate(new Date())),
  sportType = ref("");
const tracks = ref<{ id: string; segments: LngLat[][] }[]>([]),
  cursor = ref<string | null>(null),
  loading = ref(false),
  tileUrl = ref(""),
  message = ref(""),
  limited = ref(false);
const pointCount = computed(() =>
  tracks.value.reduce(
    (sum, t) => sum + t.segments.reduce((n, s) => n + s.length, 0),
    0,
  ),
);
let controller: AbortController | undefined;
function invalidate() {
  controller?.abort();
  tracks.value = [];
  cursor.value = null;
  limited.value = false;
  message.value = "";
  loading.value = false;
}
watch([start, end, sportType], invalidate);
async function load(more = false) {
  controller?.abort();
  const request = new AbortController();
  controller = request;
  if (!more) {
    tracks.value = [];
    cursor.value = null;
    limited.value = false;
  }
  loading.value = true;
  message.value = "";
  try {
    const query = new URLSearchParams({ limit: "50" });
    if (start.value) query.set("start", start.value);
    if (end.value) query.set("end", end.value);
    if (sportType.value) query.set("sportType", sportType.value);
    if (more && cursor.value) query.set("cursor", cursor.value);
    const [page, settings] = await Promise.all([
      api<{ items: TrackItem[]; nextCursor: string | null }>(
        `/api/v1/activities/track-summaries?${query}`,
        { signal: request.signal },
      ),
      tileUrl.value
        ? Promise.resolve({ mapTileUrl: tileUrl.value })
        : api<{ mapTileUrl: string }>("/api/v1/settings", {
            signal: request.signal,
          }),
    ]);
    if (request.signal.aborted) return;
    tileUrl.value = settings.mapTileUrl;
    const known = new Set(tracks.value.map((t) => t.id));
    const additions = page.items
      .filter((t) => !known.has(t.activityId))
      .map((t) => ({
        id: t.activityId,
        segments: decodeTrack(t.summary.segments!),
      }));
    const addedPoints = additions.reduce(
      (n, t) => n + t.segments.reduce((sum, s) => sum + s.length, 0),
      0,
    );
    if (
      tracks.value.length + additions.length > 500 ||
      pointCount.value + addedPoints > 100000
    ) {
      limited.value = true;
      message.value =
        "已达到地图显示上限，请缩小日期或运动类型范围后重新筛选。";
      return;
    }
    tracks.value = [...tracks.value, ...additions];
    cursor.value = page.nextCursor;
    if (!tracks.value.length)
      message.value =
        "此范围暂无可用路线。可在设置中补全已归档运动的路线摘要。";
    if (
      cursor.value &&
      (tracks.value.length === 500 || pointCount.value === 100000)
    ) {
      limited.value = true;
      message.value = "已达到地图显示上限，请缩小筛选范围。";
    }
  } catch (error) {
    if (!request.signal.aborted)
      message.value = error instanceof Error ? error.message : "路线读取失败";
  } finally {
    if (controller === request) loading.value = false;
  }
}
usePageRefresh(
  () => load(),
  () => loading.value,
);
onMounted(() => load());
onBeforeUnmount(() => {
  controller?.abort();
  tracks.value = [];
});
</script>
<template>
  <div class="page-heading">
    <div>
      <span class="eyebrow">YOUR ROUTES</span>
      <h1>路线总览<span class="warm-dot">。</span></h1>
    </div>
    <RouterLink class="button secondary" to="/dashboard/activities"
      >运动记录</RouterLink
    >
  </div>
  <form class="filter-bar" @submit.prevent="load()">
    <input v-model="start" type="date" aria-label="路线开始日期" /><span>—</span
    ><input v-model="end" type="date" aria-label="路线结束日期" />
    <select v-model="sportType" aria-label="路线运动类型">
      <option value="">全部运动</option>
      <option value="running">跑步</option>
      <option value="cycling">骑行</option>
      <option value="walking">步行</option>
      <option value="hiking">徒步</option>
    </select>
    <Button type="submit" class="button secondary" :disabled="loading"
      >筛选路线</Button
    >
  </form>
  <section class="panel">
    <div class="panel-heading">
      <h2>已加载 {{ tracks.length }} 条路线</h2>
      <MapAttribution v-if="tracks.length" source="DB" />
    </div>
    <TrackMap
      v-if="tracks.length && tileUrl"
      :tracks="tracks.map((t) => t.segments)"
      :tile-url="tileUrl"
    />
    <p v-if="message" class="chart-empty" role="status">{{ message }}</p>
    <p v-if="loading" class="chart-empty" role="status">读取路线中…</p>
    <div v-if="cursor && !limited" class="load-more">
      <Button class="button secondary" :disabled="loading" @click="load(true)"
        >加载更多路线</Button
      >
    </div>
    <RouterLink
      v-if="!tracks.length && !loading"
      class="text-link"
      to="/dashboard/settings"
      >前往设置补全路线摘要</RouterLink
    >
  </section>
</template>
