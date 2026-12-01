<script setup lang="ts">
import {
  onBeforeUnmount,
  onMounted,
  ref,
  computed,
  nextTick,
  watch,
} from "vue";
import { Button } from "base-ui-vue";
import type {
  PublicActivity,
  PublicVisibility,
  ActivityHeatmap as HeatmapData,
  PublicOverview,
  SportGroup,
} from "../../../../packages/shared/src";
import { api } from "../api";
import ActivityHeatmap from "../components/ActivityHeatmap.vue";
import Icon from "../components/Icon.vue";
import {
  compactDuration,
  numeric,
  pace,
  sportName,
  sportEmoji,
} from "../lib/format";

const sportGroups = [
  { value: "all", label: "All", title: "activities" },
  { value: "running", label: "Running", title: "running" },
  { value: "swimming", label: "Swimming", title: "swimming" },
  { value: "hiking", label: "Hiking", title: "hiking" },
  { value: "cycling", label: "Cycling", title: "cycling" },
  { value: "other", label: "Other", title: "other activities" },
] as const;
const sportGroup = ref<SportGroup>("running");
const sportTitle = computed(
  () => sportGroups.find((group) => group.value === sportGroup.value)!.title,
);
const today = new Date().toLocaleDateString("en-CA", {
  timeZone: "Asia/Shanghai",
});
const items = ref<PublicActivity[]>([]);
const heatmapData = ref<HeatmapData | null>(null);
const overview = ref<PublicOverview | null>(null);
const overviewError = ref("");
const currentStreak = computed(() => {
  if (!overview.value) return "—";
  const current = overview.value.weeks.at(-1);
  const previous = overview.value.weeks.at(-2);
  return current?.active
    ? current.streak
    : previous?.active
      ? previous.streak
      : 0;
});
const statFields = [
  { key: "count", label: "SESSIONS" },
  { key: "distanceM", label: "KILOMETRES" },
  { key: "durationSeconds", label: "HOURS" },
] as const;
function statValue(
  key: (typeof statFields)[number]["key"],
  value: number | null | undefined,
) {
  if (key === "durationSeconds")
    return numeric(value == null ? null : Math.round(value / 3600));
  return numeric(
    key === "distanceM" && value != null ? value / 1000 : value,
    key === "distanceM" ? 1 : 0,
  );
}
function changeLabel(value: number | null | undefined) {
  return value == null ? "—" : `${value > 0 ? "+" : ""}${numeric(value, 1)}%`;
}
let overviewRequestId = 0;
async function loadOverview() {
  const id = ++overviewRequestId;
  overview.value = null;
  overviewError.value = "";
  try {
    const result = await api<PublicOverview>(
      `/api/public/overview?sportGroup=${sportGroup.value}`,
    );
    if (id === overviewRequestId) overview.value = result;
  } catch {
    if (id !== overviewRequestId) return;
    overviewError.value =
      "Unable to load activity statistics. Please try again.";
  }
}
const bestDistances = [
  { key: "1k", label: "1K" },
  { key: "5k", label: "5K" },
  { key: "10k", label: "10K" },
  { key: "half", label: "Half marathon" },
  { key: "marathon", label: "Marathon" },
] as const;
function recordTime(seconds: number | null | undefined) {
  if (
    seconds === null ||
    seconds === undefined ||
    !Number.isFinite(seconds) ||
    seconds <= 0
  )
    return "—";
  const n = Math.round(seconds),
    h = Math.floor(n / 3600),
    m = Math.floor((n % 3600) / 60),
    s = n % 60;
  return h
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${m}:${String(s).padStart(2, "0")}`;
}
const visibility = ref<PublicVisibility>({
  publishPace: false,
  publishHeartRate: false,
});
const columns = computed(
  () =>
    `minmax(0, 2fr) 40px repeat(${2 + Number(visibility.value.publishPace) + Number(visibility.value.publishHeartRate)}, minmax(60px, 1fr))`,
);
const cursor = ref<string | null>(null);
const page = ref(0);
const totalPages = ref(0);
const requestedPage = ref(0);
const pageCursors = ref<(string | null)[]>([null]);
const listHeading = ref<HTMLElement | null>(null);
const loading = ref(false);
const error = ref("");
let controller: AbortController | undefined;

async function load(targetPage = page.value) {
  const pageCursor =
    targetPage === page.value + 1
      ? cursor.value
      : pageCursors.value[targetPage];
  if (targetPage < 0 || (targetPage > 0 && !pageCursor)) return;
  controller?.abort();
  const request = new AbortController();
  controller = request;
  loading.value = true;
  error.value = "";
  requestedPage.value = targetPage;
  const query = new URLSearchParams();
  query.set("sportGroup", sportGroup.value);
  if (pageCursor) query.set("cursor", pageCursor);
  try {
    const data = await api<{
      items: PublicActivity[];
      nextCursor: string | null;
      visibility: PublicVisibility;
      totalPages: number;
    }>(`/api/public/activities?${query}`, { signal: request.signal });
    if (request.signal.aborted) return;
    if (targetPage > 0 && targetPage >= data.totalPages) {
      await load(0);
      return;
    }
    totalPages.value = data.totalPages;
    visibility.value = data.visibility;
    items.value = data.items;
    cursor.value = data.nextCursor;
    pageCursors.value[targetPage] = pageCursor ?? null;
    pageCursors.value.splice(targetPage + 1);
    const changedPage = page.value !== targetPage;
    page.value = targetPage;
    if (changedPage) {
      await nextTick();
      listHeading.value?.focus({ preventScroll: true });
      listHeading.value?.scrollIntoView({ block: "start" });
    }
  } catch {
    if (!request.signal.aborted)
      error.value = "Unable to load activities. Please try again.";
  } finally {
    if (controller === request) loading.value = false;
  }
}
function speedLabel(item: PublicActivity) {
  if (
    [
      "running",
      "street_running",
      "treadmill_running",
      "walking",
      "hiking",
    ].includes(item.sport_type)
  )
    return pace(item.avg_speed_mps ?? null);
  return "—";
}
onMounted(() => {
  void load();
  void loadOverview();
});
watch(sportGroup, () => {
  cursor.value = null;
  page.value = 0;
  totalPages.value = 0;
  pageCursors.value = [null];
  items.value = [];
  heatmapData.value = null;
  void load(0);
  void loadOverview();
});
onBeforeUnmount(() => controller?.abort());
</script>

<template>
  <div
    class="public-home"
    :style="{ '--record-columns': columns }"
    :class="{ 'has-heart-rate': visibility.publishHeartRate }"
  >
    <div
      class="public-sport-filter"
      role="group"
      aria-label="Activity type filter"
    >
      <Button
        v-for="group in sportGroups"
        :key="group.value"
        type="button"
        class="sport-filter-button"
        :aria-pressed="sportGroup === group.value"
        @click="sportGroup = group.value"
        >{{ group.label }}</Button
      >
    </div>
    <section
      class="panel public-stats"
      :class="{ 'without-records': sportGroup !== 'running' }"
      aria-label="Activity statistics and personal records"
    >
      <article class="stat-card">
        <h2>All-time {{ sportTitle }}</h2>
        <dl>
          <div v-for="field in statFields" :key="field.key">
            <dt>{{ field.label }}</dt>
            <dd>
              <strong>{{
                statValue(field.key, overview?.totals[field.key])
              }}</strong>
            </dd>
          </div>
        </dl>
      </article>
      <article class="stat-card">
        <h2>This month</h2>
        <dl>
          <div v-for="field in statFields" :key="field.key">
            <dt>
              <small
                class="month-change"
                title="Compared with the previous full calendar month. A percentage is unavailable when the previous month was zero and this month is nonzero."
                >vs last month
                {{ changeLabel(overview?.changes[field.key]) }}</small
              >
              {{ field.label }}
            </dt>
            <dd>
              <strong>{{
                statValue(field.key, overview?.month[field.key])
              }}</strong>
            </dd>
          </div>
        </dl>
      </article>
      <article v-if="sportGroup === 'running'" class="records-card">
        <h2>Personal bests</h2>
        <dl>
          <template
            v-for="distance in heatmapData?.runningRecords?.fastestTimes
              ? bestDistances
              : []"
            :key="distance.key"
            ><div>
              <dt>{{ distance.label }}</dt>
              <dd>
                {{
                  recordTime(
                    heatmapData?.runningRecords?.fastestTimes?.[distance.key],
                  )
                }}
              </dd>
            </div></template
          >
          <div>
            <dt>Longest run</dt>
            <dd>
              {{
                numeric(
                  heatmapData?.runningRecords?.longestDistanceM == null
                    ? null
                    : heatmapData.runningRecords.longestDistanceM / 1000,
                  2,
                )
              }}<small> km</small>
            </dd>
          </div>
        </dl>
      </article>
    </section>
    <p v-if="overviewError" class="overview-error" role="alert">
      {{ overviewError }}
      <Button class="button secondary" @click="loadOverview">Retry</Button>
    </p>
    <ActivityHeatmap
      class="panel public-heatmap"
      :today="today"
      :refresh-key="0"
      endpoint="/api/public/heatmap"
      :sport-group="sportGroup"
      locale="en"
      :show-summary="false"
      @data-change="heatmapData = $event"
    >
      <template #legend-end>
        <span class="public-streak"
          >{{ currentStreak }}-week activity streak</span
        >
      </template>
    </ActivityHeatmap>

    <section
      class="panel public-activities"
      aria-labelledby="public-activities-title"
      :aria-busy="loading"
    >
      <div class="public-list-heading">
        <h2 id="public-activities-title" ref="listHeading" tabindex="-1">
          Activities
        </h2>
      </div>
      <div v-if="items.length" class="public-records">
        <div class="public-record-labels" aria-hidden="true">
          <span>Activity / Date</span><span>Type</span><span>Distance</span
          ><span>Duration</span><span v-if="visibility.publishPace">Pace</span
          ><span v-if="visibility.publishHeartRate">Heart rate</span>
        </div>
        <ul>
          <li v-for="item in items" :key="item.id" class="public-record">
            <div class="public-record-name">
              <div class="public-record-text">
                <div class="public-record-title">
                  <strong :title="item.name">{{ item.name }}</strong>
                  <span
                    v-if="item.eventType?.toLowerCase() === 'race'"
                    class="race-badge"
                    >Race</span
                  >
                </div>
                <time :datetime="item.local_date">{{ item.local_date }}</time>
              </div>
            </div>
            <div class="public-type">
              <span
                role="img"
                :aria-label="sportName(item.sport_type, 'en')"
                :title="sportName(item.sport_type, 'en')"
                >{{ sportEmoji(item.sport_type) }}</span
              >
            </div>
            <div class="public-distance">
              <strong>{{
                numeric(
                  item.distance_m === null ? null : item.distance_m / 1000,
                  2,
                )
              }}</strong><small> km</small>
            </div>
            <div class="public-duration">
              <span class="sr-only">Duration </span
              >{{ compactDuration(item.duration_s) }}
            </div>
            <div v-if="visibility.publishPace" class="public-speed">
              <span class="sr-only">Pace </span>{{ speedLabel(item) }}
            </div>
            <div v-if="visibility.publishHeartRate" class="public-heart-rate">
              <span class="sr-only">Average heart rate </span
              >{{ numeric(item.avg_hr) }}<small> bpm</small>
            </div>
          </li>
        </ul>
      </div>
      <p v-if="loading && !items.length" class="chart-empty" role="status">
        Loading activities…
      </p>
      <div v-else-if="error" class="public-message" role="alert">
        <p>{{ error }}</p>
        <Button class="button secondary" @click="load(requestedPage)"
          >Retry</Button
        >
      </div>
      <div v-else-if="!items.length" class="public-empty" role="status">
        <Icon name="activity" :size="28" />
        <p>No activities yet</p>
      </div>
      <nav
        v-if="items.length || page > 0"
        class="public-pagination"
        aria-label="Activity pages"
      >
        <Button
          class="button secondary"
          :disabled="loading || page === 0"
          @click="load(page - 1)"
          >Previous</Button
        >
        <span aria-live="polite">Page {{ page + 1 }} of {{ totalPages }}</span>
        <Button
          class="button secondary"
          :disabled="loading || !cursor"
          @click="load(page + 1)"
          >Next</Button
        >
      </nav>
    </section>
  </div>
</template>

<style scoped>
.public-home {
  max-width: 960px;
  margin: 0 auto;
  padding: 0 28px 64px;
}
.public-sport-filter {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 4px;
  margin-bottom: 24px;
}
.sport-filter-button {
  height: 32px;
  padding: 0 12px;
  border: 1px solid transparent;
  border-radius: var(--radius);
  color: var(--text-2);
  font-size: 11px;
  background: transparent;
}
.sport-filter-button:hover {
  background: var(--list-hover);
}
.sport-filter-button[aria-pressed="true"] {
  border-color: var(--border-1);
  background: var(--input);
  color: var(--text-1);
}
.public-stats.without-records {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.public-heatmap {
  position: relative;
  margin-bottom: 24px;
}
.public-stats {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(210px, 1.25fr);
  margin-bottom: 24px;
}
.public-stats > article {
  position: relative;
}
.public-stats > article + article::before {
  content: "";
  position: absolute;
  left: 0;
  top: 36px;
  bottom: 36px;
  width: 1px;
  background: var(--border-1);
}
.stat-card {
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 0;
  min-width: 0;
}
.stat-card h2,
.records-card h2 {
  color: var(--text-2);
  font-size: 12px;
  font-weight: 400;
}
.stat-card dl {
  display: grid;
  gap: 12px;
  margin: 16px 0 0;
}
.stat-card dl > div {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  align-items: end;
}
.stat-card dt {
  grid-column: 2;
  grid-row: 1;
  font-size: 10px;
  letter-spacing: 0.03em;
  color: var(--text-2);
  text-align: right;
  padding-bottom: 4px;
}
.stat-card dd {
  grid-column: 1;
  grid-row: 1;
  margin: 0;
  font-variant-numeric: tabular-nums;
  text-align: left;
}
.month-change {
  display: block;
  font-size: 9px;
  color: var(--text-2);
  margin-bottom: 2px;
  letter-spacing: normal;
}
.overview-error {
  font-size: 12px;
  color: var(--text-2);
  margin-bottom: 24px;
}
.stat-card strong {
  font-size: 32px;
  font-weight: 700;
  font-style: italic;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.records-card small {
  font-size: 10px;
  color: var(--text-2);
}
.records-card {
  padding: 16px;
  grid-column: -2 / -1;
  min-width: 0;
}
.records-card h2 {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}
.records-card dl {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px 8px;
  margin-top: 16px;
}
.records-card dt {
  font-size: 10px;
  line-height: 14px;
  color: var(--text-2);
}
.records-card dd {
  margin: 3px 0 0;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.public-heatmap :deep(.heatmap-plot) {
  margin-top: 16px;
  margin-right: 100px;
}
.public-heatmap :deep(.heatmap-heading) {
  padding-right: 100px;
}
.public-heatmap :deep(.heatmap-years) {
  position: absolute;
  top: 15px;
  right: 15px;
  bottom: 60px;
  width: 68px;
  flex-direction: column;
  gap: 4px;
  overflow-x: hidden;
  overflow-y: auto;
}
.public-heatmap :deep(.heatmap-year) {
  width: 100%;
  min-height: 28px;
  text-align: right;
}
.public-streak {
  margin-left: auto;
  color: var(--text-2);
  font-size: 10px;
  line-height: 12px;
  text-align: right;
}
@media (max-width: 900px) {
  .public-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .records-card {
    grid-column: 1 / -1;
  }
  .public-stats > article:nth-child(3)::before {
    display: none;
  }
}
@media (max-width: 600px) {
  .public-stats,
  .public-stats.without-records {
    grid-template-columns: minmax(0, 1fr);
  }
  .public-stats > article + article::before {
    top: 0;
    bottom: auto;
    left: 36px;
    right: 36px;
    width: auto;
    height: 1px;
  }
  .public-stats > article:nth-child(3)::before {
    display: block;
  }
}
.public-heatmap :deep(.heatmap-footer) {
  width: var(--heatmap-grid-width);
  max-width: calc(100% - 124px);
  margin-right: 100px;
  margin-bottom: 24px;
}
.public-list-heading,
.public-heatmap :deep(.heatmap-heading) {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  height: 54px;
  padding: 15px;
}
.public-list-heading h2,
.public-heatmap :deep(.heatmap-heading h2) {
  font-size: 16px;
  line-height: 24px;
  padding-top: 0;
}
.public-list-heading h2 {
  scroll-margin-top: 80px;
}
@media (max-width: 600px) {
  .public-heatmap :deep(.heatmap-heading) {
    padding-right: 15px;
  }
  .public-heatmap :deep(.heatmap-plot) {
    margin-right: 24px;
  }
  .public-heatmap :deep(.heatmap-footer) {
    max-width: calc(100% - 48px);
    margin-right: 24px;
  }
}
.public-pagination {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 8px;
  padding: 16px 24px;
  border-top: 1px solid var(--border-1);
  color: var(--text-2);
  font-size: 12px;
}
.public-pagination > :first-child {
  justify-self: start;
}
.public-pagination > span {
  text-align: center;
}
.public-pagination > :last-child {
  justify-self: end;
}
@media (max-width: 600px) {
  .public-pagination {
    padding: 16px;
  }
}
.public-record-labels,
.public-record {
  display: grid;
  grid-template-columns: var(--record-columns);
  gap: 16px;
  align-items: center;
}
.public-record-labels {
  height: 32px;
  padding: 0 24px;
  line-height: 16px;
  background: var(--background-2);
  color: var(--text-2);
  font-size: 11px;
}
.public-records ul {
  list-style: none;
  padding: 0;
  margin: 0;
}
.public-record {
  min-height: 56px;
  padding: 8px 24px;
  border-top: 1px solid var(--border-1);
  font-size: 13px;
}
.public-record-name {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  line-height: 18px;
}
.public-record-text {
  min-width: 0;
  width: 100%;
}
.public-record-title {
  display: flex;
  align-items: center;
  min-width: 0;
}
.public-record-name strong {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-weight: 600;
}
.public-type {
  font-size: 20px;
  line-height: 1;
}
.public-record-name time {
  display: block;
  color: var(--text-2);
  font-size: 11px;
  margin-top: 2px;
  line-height: 16px;
}
.race-badge {
  flex-shrink: 0;
  display: inline-block;
  margin-left: 8px;
  padding: 1px 5px;
  border: 1px solid var(--accent-warm-300);
  color: var(--accent-warm-500);
  border-radius: var(--radius);
  font-size: 10px;
  line-height: 14px;
}
.public-distance strong {
  font-size: 19px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
.public-distance small,
.public-speed {
  color: var(--text-2);
}
.public-empty,
.public-message {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 48px 20px;
  color: var(--text-2);
  font-size: 13px;
  text-align: center;
}
@media (max-width: 600px) {
  .public-home {
    padding: 0 20px 40px;
  }
  .public-record-labels {
    display: none;
  }
  .public-record {
    grid-template-columns: minmax(0, 1fr) auto auto;
    grid-template-areas: "name type distance" "duration pace pace";
    gap: 6px;
    padding: 10px 16px;
  }
  .public-record-name {
    grid-area: name;
  }
  .public-type {
    grid-area: type;
  }
  .public-distance {
    grid-area: distance;
    text-align: right;
  }
  .public-duration {
    grid-area: duration;
    color: var(--text-2);
    font-size: 12px;
  }
  .has-heart-rate .public-record {
    grid-template-areas: "name type distance" "duration pace heart";
  }
  .public-heart-rate {
    grid-area: heart;
    text-align: right;
    font-size: 12px;
    color: var(--text-2);
  }
  .public-speed {
    grid-area: pace;
    text-align: right;
    font-size: 12px;
  }
}
</style>
