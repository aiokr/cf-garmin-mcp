<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { storeToRefs } from "pinia";
import { useActivityView, type ActivityView } from "../stores/activity-view";
import { useToasts } from "../stores/toasts";
import { Button } from "base-ui-vue";
import { api } from "../api";
import type { ActivitySummary } from "../../../../packages/shared/src";
import ActivityTable from "../components/ActivityTable.vue";
import ActivityCalendar from "../components/ActivityCalendar.vue";
import EmptyState from "../components/EmptyState.vue";
import Icon from "../components/Icon.vue";
import { usePageRefresh } from "../composables/page-refresh";
const toasts = useToasts();
const items = ref<ActivitySummary[]>([]);
const cursor = ref<string | null>(null);
const loading = ref(false);
const search = ref("");
const sport = ref("");
const start = ref("");
const end = ref("");
const ActivityMap = defineAsyncComponent(
  () => import("../components/ActivityMap.vue"),
);
const map = ref<{ reload: () => Promise<void>; loading: boolean } | null>(null);
const route = useRoute();
const router = useRouter();
const activityView = useActivityView();
const { view } = storeToRefs(activityView);
watch(() => route.query.view, activityView.select, { immediate: true });
function selectView(value: ActivityView) {
  void router.replace({ query: { ...route.query, view: value } });
}
const now = new Date();
const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
const month = ref(currentMonth);
const filterMenu = ref<HTMLDetailsElement | null>(null);
const calendarFilters = ref({ search: "", sport: "", start: "", end: "" });
const monthRange = computed(() => {
  const [year, number] = month.value.split("-").map(Number);
  return {
    start: `${month.value}-01`,
    end: `${month.value}-${new Date(year, number, 0).getDate()}`,
  };
});
const mapFilters = computed(() => ({
  ...calendarFilters.value,
  start: calendarFilters.value.start || monthRange.value.start,
  end: calendarFilters.value.end || monthRange.value.end,
}));
function moveMonth(offset: number) {
  const date = new Date(`${month.value}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  month.value = date.toISOString().slice(0, 7);
}
function selectMonth(event: Event) {
  const input = event.target as HTMLInputElement;
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(input.value)) month.value = input.value;
  else input.value = month.value;
}
async function load(more = false) {
  if (!more) {
    calendarFilters.value = {
      search: search.value,
      sport: sport.value,
      start: start.value,
      end: end.value,
    };
    if (filterMenu.value) filterMenu.value.open = false;
  }
  if (view.value === "map" || view.value === "calendar") return;
  loading.value = true;
  try {
    const query = new URLSearchParams({ limit: "25" });
    if (calendarFilters.value.search)
      query.set("search", calendarFilters.value.search);
    if (calendarFilters.value.sport)
      query.set("sport", calendarFilters.value.sport);
    query.set("start", mapFilters.value.start);
    query.set("end", mapFilters.value.end);
    if (more && cursor.value) query.set("cursor", cursor.value);
    const data = await api<{
      items: ActivitySummary[];
      nextCursor: string | null;
    }>(`/api/v1/activities?${query}`);
    items.value = more ? [...items.value, ...data.items] : data.items;
    cursor.value = data.nextCursor;
  } catch (e) {
    toasts.add(e instanceof Error ? e.message : "加载失败", "error");
  } finally {
    loading.value = false;
  }
}
watch([search, sport, start, end], () => {
  cursor.value = null;
});
usePageRefresh(
  () => load(),
  () => (view.value === "map" ? (map.value?.loading ?? true) : loading.value),
);
watch([view, month], () => {
  void load();
});
onMounted(() => {
  void load();
});
</script>
<template>
  <Teleport defer to="#route-header-content">
    <div class="activity-toolbar">
      <div class="month-controls">
        <Button class="icon-button" aria-label="上个月" @click="moveMonth(-1)"
          ><Icon name="previous" :size="16"
        /></Button>
        <input
          :value="month"
          type="month"
          aria-label="月份"
          required
          @change="selectMonth"
        />
        <Button class="icon-button" aria-label="下个月" @click="moveMonth(1)"
          ><Icon name="next" :size="16"
        /></Button>
        <Button class="button secondary" @click="month = currentMonth"
          >本月</Button
        >
      </div>
      <div class="toolbar-actions">
        <form class="activity-filters" @submit.prevent="load()">
          <input
            v-model="search"
            class="activity-search"
            aria-label="搜索运动名称"
            placeholder="搜索运动…"
            maxlength="100"
          />
          <details ref="filterMenu" class="filter-menu">
            <summary>筛选</summary>
            <div class="filter-fields">
              <select v-model="sport" aria-label="运动类型">
                <option value="">全部运动</option>
                <option value="running">跑步</option>
                <option value="cycling">骑行</option>
                <option value="walking">步行</option>
                <option value="hiking">徒步</option>
                <option value="swimming">游泳</option>
              </select>
              <input v-model="start" type="date" aria-label="开始日期" />
              <input v-model="end" type="date" aria-label="结束日期" />
              <Button type="submit" class="button secondary" :disabled="loading"
                >应用</Button
              >
            </div>
          </details>
        </form>
        <div
          class="activity-view-switch"
          role="group"
          aria-label="运动记录视图"
        >
          <Button
            v-for="option in [
              { value: 'list', label: '列表' },
              { value: 'calendar', label: '日历' },
              { value: 'map', label: '地图' },
            ] as const"
            :key="option.value"
            class="button secondary"
            :aria-pressed="view === option.value"
            @click="selectView(option.value)"
            >{{ option.label }}</Button
          >
        </div>
      </div>
    </div>
  </Teleport>
  <section class="panel activity-frame">
    <ActivityCalendar
      v-if="view === 'calendar'"
      :filters="calendarFilters"
      :month="month"
    />
    <ActivityMap v-else-if="view === 'map'" ref="map" :filters="mapFilters" />
    <template v-else>
      <p v-if="loading && !items.length" class="chart-empty" role="status">
        读取中…
      </p>
      <ActivityTable v-else-if="items.length" :items="items" />
      <EmptyState v-else icon="activity" title="暂无运动记录" description="" />
      <div v-if="cursor" class="load-more">
        <Button
          class="button secondary"
          :disabled="loading"
          @click="load(true)"
          >{{ loading ? "读取中…" : "加载更多" }}</Button
        >
      </div>
    </template>
  </section>
</template>

<style scoped>
.activity-frame {
  border: 0;
  border-radius: 0;
}
.activity-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  width: 100%;
}
.month-controls,
.toolbar-actions,
.activity-filters,
.activity-view-switch {
  display: flex;
  align-items: center;
  gap: 6px;
}
.month-controls,
.activity-view-switch {
  flex-shrink: 0;
}
.toolbar-actions {
  margin-left: auto;
  flex-wrap: wrap;
  justify-content: flex-end;
}
.month-controls > button,
.month-controls > input,
.activity-toolbar .button,
.activity-search,
.filter-menu > summary {
  height: 36px;
  min-height: 36px;
  border: 0;
  border-radius: var(--radius);
  padding-block: 0;
  background: transparent;
}
.month-controls > input {
  width: 145px;
  padding-inline: 8px;
}
.activity-toolbar .icon-button {
  width: 32px;
}
.activity-toolbar .button {
  padding-inline: 12px;
}
.activity-search {
  width: 160px;
  padding-inline: 8px;
  font-size: 12px;
}
.activity-view-switch [aria-pressed="true"] {
  background: var(--primary-50);
  color: var(--primary-600);
}
.filter-menu {
  position: relative;
}
.filter-menu > summary {
  display: flex;
  align-items: center;
  padding-inline: 10px;
  cursor: pointer;
  font-size: 12px;
  list-style: none;
}
.filter-menu > summary::-webkit-details-marker {
  display: none;
}
.filter-menu[open] > summary {
  background: var(--list-hover);
}
.filter-fields {
  position: absolute;
  top: 100%;
  right: 0;
  width: 230px;
  display: grid;
  gap: 10px;
  padding: 12px;
  background: var(--background-1);
  border: 1px solid var(--border-1);
  border-radius: var(--radius);
  box-shadow: 0 8px 24px color-mix(in srgb, var(--text-1) 10%, transparent);
}
.filter-fields input,
.filter-fields select {
  width: 100%;
  min-width: 0;
}
@media (max-width: 600px) {
  .toolbar-actions {
    width: 100%;
    justify-content: space-between;
  }
  .activity-filters {
    min-width: 0;
    flex: 1;
  }
  .activity-search {
    width: 100%;
    min-width: 60px;
  }
  .filter-fields {
    right: auto;
    left: -100px;
  }
}
</style>
