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
import {
  decodeTrack,
  type TrackItem,
  type LngLat,
} from "../../../../packages/shared/src";
const TrackMap = defineAsyncComponent(
  () => import("../components/TrackMap.vue"),
);
const props = defineProps<{
  filters: { search: string; sport: string; start: string; end: string };
}>();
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
watch(
  () => props.filters,
  () => {
    invalidate();
    void load();
  },
);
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
    if (props.filters.start) query.set("start", props.filters.start);
    if (props.filters.end) query.set("end", props.filters.end);
    if (props.filters.sport) query.set("sportType", props.filters.sport);
    if (props.filters.search) query.set("search", props.filters.search);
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
defineExpose({ reload: () => load(), loading });
onMounted(() => load());
onBeforeUnmount(() => {
  controller?.abort();
  tracks.value = [];
});
</script>
<template>
  <section class="activity-map">
    <TrackMap
      v-if="tracks.length && tileUrl"
      compact-attribution
      :tracks="tracks.map((t) => t.segments)"
      :tile-url="tileUrl"
    />
    <div
      v-if="message || loading || (cursor && !limited) || !tracks.length"
      class="map-status"
    >
      <p v-if="message" role="status">{{ message }}</p>
      <p v-if="loading" role="status">读取路线中…</p>
      <Button
        v-else-if="cursor && !limited"
        class="button secondary"
        @click="load(true)"
        >加载更多路线</Button
      >
      <RouterLink
        v-if="!tracks.length && !loading"
        class="text-link"
        to="/dashboard/settings"
        >前往设置补全路线摘要</RouterLink
      >
    </div>
  </section>
</template>
<style scoped>
.activity-map {
  display: grid;
  height: calc(100dvh - var(--topbar-height));
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
}
.activity-map :deep(.map-panel),
.map-status {
  grid-area: 1 / 1;
}
.activity-map :deep(.track-map) {
  height: 100%;
  margin: 0;
}
.map-status {
  place-self: center;
  z-index: 1;
  display: grid;
  justify-items: center;
  gap: 8px;
  padding: 10px 14px;
  background: var(--background-1);
  border-radius: var(--radius);
  font-size: 13px;
  text-align: center;
}
.activity-map :deep(.map-panel) + .map-status {
  align-self: end;
  margin-bottom: 16px;
}
</style>
