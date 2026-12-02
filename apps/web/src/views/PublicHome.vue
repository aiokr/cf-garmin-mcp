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
  ActivityHeatmap as HeatmapData,
  PublicOverview,
  SportGroup,
} from "../../../../packages/shared/src";
import { api } from "../api";
import ActivityHeatmap from "../components/ActivityHeatmap.vue";
import AnimatedNumber from "../components/AnimatedNumber.vue";
import ActivityThumbnail from "../components/ActivityThumbnail.vue";
import { useSession } from "../stores/session";
import Icon from "../components/Icon.vue";
import { compactDuration, numeric } from "../lib/format";

const sportGroups = [
  { value: "all", label: "All", title: "activities", icon: "grid" },
  {
    value: "running",
    label: "Running",
    title: "running",
    icon: "person-running",
  },
  {
    value: "swimming",
    label: "Swimming",
    title: "swimming",
    icon: "person-swimming",
  },
  { value: "hiking", label: "Hiking", title: "hiking", icon: "person-walking" },
  {
    value: "cycling",
    label: "Cycling",
    title: "cycling",
    icon: "person-cycling",
  },
  {
    value: "strength",
    label: "Strength training",
    title: "strength training",
    icon: "biceps-flexed",
  },
  {
    value: "other",
    label: "Other",
    title: "other activities",
    icon: "hand-fist",
  },
] as const;
const sportGroup = ref<SportGroup>("all");
const session = useSession();
const overviewAccent = computed(() =>
  sportGroup.value === "all"
    ? undefined
    : sportGroup.value === "hiking"
      ? "var(--hiking-600)"
      : `var(--heatmap-${sportGroup.value}-2)`,
);
const sportTitle = computed(
  () => sportGroups.find((group) => group.value === sportGroup.value)!.title,
);
const today = new Date().toLocaleDateString("en-CA", {
  timeZone: "Asia/Shanghai",
});
const items = ref<PublicActivity[]>([]);
const heatmapData = ref<HeatmapData | null>(null);
const overview = ref<PublicOverview | null>(null);
const overviewLoading = ref(true);
const heatmapLoading = ref(true);
const heroMetric = computed(() => {
  const strength = sportGroup.value === "strength";
  const value = strength
    ? overview.value?.totals.durationSeconds
    : overview.value?.totals.distanceM;
  return {
    value: (value ?? 0) / (strength ? 60 : 1000),
    unit: strength ? "min" : "km",
    caption: strength ? "All-time duration" : "All-time distance",
  };
});
const overviewError = ref("");
const currentStreak = computed(() => {
  if (!overview.value) return 0;
  const current = overview.value.weeks.at(-1);
  const previous = overview.value.weeks.at(-2);
  return current?.active
    ? current.streak
    : previous?.active
      ? previous.streak
      : 0;
});
const statFields = [
  { key: "distanceM", label: "Distance" },
  { key: "count", label: "Activities" },
  { key: "durationSeconds", label: "Duration" },
] as const;
const monthLabel =
  new Intl.DateTimeFormat("en", {
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${today}T00:00:00Z`)) + ` / ${today.slice(0, 4)}`;
function statValue(
  key: (typeof statFields)[number]["key"],
  value: number | null | undefined,
) {
  if (key === "durationSeconds")
    return value == null ? "—" : compactDuration(value).replace(/ 0m$/, "");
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
  overviewLoading.value = true;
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
  } finally {
    if (id === overviewRequestId) overviewLoading.value = false;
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
const currentYear = Number(today.slice(0, 4));
const activityYear = ref(currentYear);
const firstYear = ref(currentYear);
const requestedYear = ref(currentYear);
const listHeading = ref<HTMLElement | null>(null);
const loading = ref(false);
const error = ref("");
let controller: AbortController | undefined;

async function load(targetYear = activityYear.value) {
  if (targetYear < 1970 || targetYear > currentYear) return;
  controller?.abort();
  const request = new AbortController();
  controller = request;
  loading.value = true;
  error.value = "";
  requestedYear.value = targetYear;
  const query = new URLSearchParams({
    sportGroup: sportGroup.value,
    year: String(targetYear),
  });
  try {
    const data = await api<{
      items: PublicActivity[];
      firstYear: number;
    }>(`/api/public/activities?${query}`, { signal: request.signal });
    if (request.signal.aborted) return;
    firstYear.value = data.firstYear;
    items.value = data.items;
    const changedYear = activityYear.value !== targetYear;
    activityYear.value = targetYear;
    if (changedYear) {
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
onMounted(() => {
  void load();
  void loadOverview();
});
watch(sportGroup, () => {
  items.value = [];
  void load();
  void loadOverview();
});
onBeforeUnmount(() => controller?.abort());
</script>

<template>
  <div class="public-home" :style="{ '--overview-accent': overviewAccent }">
    <div
      class="public-sport-filter"
      role="group"
      aria-label="Activity type filter"
    >
      <div class="sport-filter-options">
        <Button
          v-for="group in sportGroups"
          :key="group.value"
          type="button"
          class="sport-filter-button"
          :data-sport="group.value"
          :aria-label="group.label"
          :title="group.label"
          :aria-pressed="sportGroup === group.value"
          @click="sportGroup = group.value"
        >
          <span
            class="sport-filter-edge sport-filter-edge-start"
            aria-hidden="true"
          />
          <span class="sport-filter-content">
            <span class="sport-filter-foreground">
              <Icon :name="group.icon" :size="18" />
              <span class="sport-filter-label" aria-hidden="true">{{
                group.label
              }}</span>
            </span>
          </span>
          <span
            class="sport-filter-edge sport-filter-edge-end"
            aria-hidden="true"
          />
        </Button>
      </div>
    </div>
    <section
      class="panel public-stats"
      :aria-busy="overviewLoading"
      aria-label="Activity statistics and personal records"
    >
      <article class="distance-overview" :aria-label="`All-time ${sportTitle}`">
        <h2 class="distance-caption">{{ heroMetric.caption }}</h2>
        <div class="distance-hero">
          <div class="distance-total">
            <strong
              ><AnimatedNumber
                :value="heroMetric.value"
                :loading="overviewLoading"
                :format="
                  (value) =>
                    value.toLocaleString('zh-CN', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })
                "
            /></strong>
            <span>{{ heroMetric.unit }}</span>
          </div>
          <div class="distance-stripes" aria-hidden="true"><i /><i /><i /></div>
        </div>
        <dl class="distance-details">
          <div>
            <dt>Activities</dt>
            <dd>
              <AnimatedNumber
                :value="overview?.totals.count"
                :loading="overviewLoading"
              />
            </dd>
          </div>
          <div>
            <dt>Duration</dt>
            <dd>
              <AnimatedNumber
                :value="overview?.totals.durationSeconds"
                :loading="overviewLoading"
                :format="(value) => statValue('durationSeconds', value)"
              />
            </dd>
          </div>
          <div>
            <dt>Week streak</dt>
            <dd>
              <AnimatedNumber
                :value="currentStreak"
                :loading="overviewLoading"
              />
            </dd>
          </div>
        </dl>
      </article>
      <article class="month-overview">
        <div class="month-heading">
          <h2>{{ monthLabel }}</h2>
        </div>
        <dl>
          <div v-for="field in statFields" :key="field.key">
            <dt
              :title="`Compared with the previous full calendar month: ${changeLabel(overview?.changes[field.key])}`"
            >
              {{ field.label }}
            </dt>
            <dd>
              <strong
                ><AnimatedNumber
                  :value="overview?.month[field.key]"
                  :loading="overviewLoading"
                  :format="(value) => statValue(field.key, value)"
                /><small v-if="field.key === 'distanceM'"> km</small></strong
              >
            </dd>
          </div>
        </dl>
      </article>
    </section>
    <section
      v-if="sportGroup === 'running'"
      class="records-card"
      aria-labelledby="personal-bests-title"
    >
      <h2 id="personal-bests-title">Personal bests</h2>
      <dl>
        <template v-for="distance in bestDistances" :key="distance.key"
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
      @loading-change="heatmapLoading = $event"
    >
      <template #legend-end>
        <span class="public-streak"
          ><AnimatedNumber
            :value="currentStreak"
            :loading="overviewLoading || heatmapLoading"
          />-week activity streak</span
        >
      </template>
    </ActivityHeatmap>

    <section
      class="public-activities"
      aria-labelledby="public-activities-title"
      :aria-busy="loading"
    >
      <div class="public-list-heading">
        <h2 id="public-activities-title" ref="listHeading" tabindex="-1">
          Activities
        </h2>
      </div>
      <div v-if="items.length" class="public-records">
        <ul>
          <li v-for="item in items" :key="item.id" class="public-record">
            <div v-if="session.owner" class="public-track-preview">
              <ActivityThumbnail
                :id="item.id"
                :name="item.name"
                :revision="item.thumbnailRevision ?? item.local_date"
              />
            </div>
            <div v-else class="public-track-preview">
              <ActivityThumbnail
                v-if="item.thumbnailUrl"
                :id="item.id"
                :name="item.name"
                :src="item.thumbnailUrl"
              />
              <span
                v-else
                class="public-track-private"
                role="img"
                aria-label="Activity visualization is private"
                ><Icon name="activity" :size="36"
              /></span>
            </div>
            <time class="public-record-date" :datetime="item.local_date">{{
              item.local_date.slice(2).replaceAll("-", ".")
            }}</time>
            <div class="public-record-metrics">
              <span class="public-distance">
                <span class="sr-only">Distance </span>
                <strong>{{
                  numeric(
                    item.distance_m === null ? null : item.distance_m / 1000,
                    2,
                  )
                }}</strong><small> km</small>
              </span>
            </div>
          </li>
        </ul>
      </div>
      <p v-if="loading && !items.length" class="chart-empty" role="status">
        Loading activities…
      </p>
      <div v-else-if="error" class="public-message" role="alert">
        <p>{{ error }}</p>
        <Button class="button secondary" @click="load(requestedYear)"
          >Retry</Button
        >
      </div>
      <div v-else-if="!items.length" class="public-empty" role="status">
        <Icon name="activity" :size="28" />
        <p>No activities in {{ activityYear }}</p>
      </div>
      <nav class="public-pagination" aria-label="Activity years">
        <Button
          class="button secondary"
          :disabled="loading || activityYear <= firstYear"
          @click="load(activityYear - 1)"
          >Previous year</Button
        >
        <span aria-live="polite">{{ activityYear }}</span>
        <Button
          class="button secondary"
          :disabled="loading || activityYear >= currentYear"
          @click="load(activityYear + 1)"
          >Next year</Button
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
.distance-caption,
.records-card h2,
.public-list-heading h2,
.public-heatmap :deep(.heatmap-heading h2) {
  position: relative;
  padding-left: 16px;
}
.distance-caption::before,
.records-card h2::before,
.public-list-heading h2::before,
.public-heatmap :deep(.heatmap-heading h2)::before {
  content: "";
  position: absolute;
  top: 0;
  left: 0;
  width: 6px;
  height: 1lh;
  background-color: var(--overview-accent, #74859f);
  transform: skewX(-12deg);
  transition: background-color 260ms ease;
}
@media (prefers-reduced-motion: reduce) {
  .distance-caption::before,
  .records-card h2::before,
  .public-list-heading h2::before,
  .public-heatmap :deep(.heatmap-heading h2)::before {
    transition: none;
  }
}
.public-sport-filter {
  width: 100%;
  overflow-x: auto;
  margin-bottom: 20px;
  padding: 4px;
  scrollbar-width: none;
}
.sport-filter-options {
  display: flex;
  gap: 0;
  width: max-content;
  margin-left: auto;
}
.sport-filter-button {
  --filter-background: var(--heatmap-other-2);
  --filter-duration: 260ms;
  display: flex;
  flex-shrink: 0;
  align-items: stretch;
  min-width: 0;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 0;
  color: #fff;
  font-size: 11px;
  background: var(--filter-background);
  transform: skewX(-12deg);
}
.sport-filter-content {
  display: flex;
  align-items: center;
  padding: 0 10px;
  background: transparent;
  transition:
    background-color var(--filter-duration) ease,
    color var(--filter-duration) ease;
}
.sport-filter-foreground {
  display: flex;
  align-items: center;
  transform: skewX(12deg);
}
.sport-filter-foreground :deep(svg) {
  flex-shrink: 0;
}
.sport-filter-label {
  max-width: 0;
  margin-left: 0;
  overflow: hidden;
  opacity: 0;
  white-space: nowrap;
  transition:
    max-width var(--filter-duration) ease,
    margin-left var(--filter-duration) ease,
    opacity var(--filter-duration) ease;
}
.sport-filter-edge {
  flex: 0 0 0;
  transition: flex-basis var(--filter-duration) ease;
}
.sport-filter-button + .sport-filter-button {
  margin-left: -1px;
}
.sport-filter-button[data-sport="all"] {
  --filter-background: #74859f;
}
.sport-filter-button[data-sport="running"] {
  --filter-background: var(--heatmap-running-2);
}
.sport-filter-button[data-sport="swimming"] {
  --filter-background: var(--heatmap-swimming-2);
}
.sport-filter-button[data-sport="cycling"] {
  --filter-background: var(--heatmap-cycling-2);
}
.sport-filter-button[data-sport="hiking"] {
  --filter-background: var(--hiking-600);
}
.sport-filter-button[data-sport="strength"] {
  --filter-background: var(--heatmap-strength-2);
}
.sport-filter-button:hover {
  opacity: 0.88;
}
.sport-filter-button[aria-pressed="true"] {
  font-weight: 600;
}
.sport-filter-button[aria-pressed="true"] .sport-filter-content {
  background: var(--background-1);
  color: var(--text-1);
}
.sport-filter-button[aria-pressed="true"] .sport-filter-edge-start {
  flex-basis: 8px;
}
.sport-filter-button[aria-pressed="true"] .sport-filter-edge-end {
  flex-basis: 22px;
}
.sport-filter-button[aria-pressed="true"] .sport-filter-label {
  max-width: 110px;
  margin-left: 7px;
  opacity: 1;
}
@media (prefers-reduced-motion: reduce) {
  .sport-filter-button {
    --filter-duration: 0ms;
  }
}
.public-heatmap {
  position: relative;
  width: 100%;
  max-width: 960px;
  overflow: visible;
  border: 0;
  border-radius: 0;
  margin-bottom: 24px;
}
.public-stats {
  display: grid;
  gap: 16px;
  margin-bottom: 24px;
  padding: clamp(20px, 3.5vw, 36px) 0 16px;
  border: 0;
  border-radius: 0;
}
.distance-overview {
  min-width: 0;
}
.distance-hero {
  display: flex;
  align-items: center;
  gap: 24px;
  margin: 6px 0 0;
}
.distance-total {
  display: flex;
  flex: 1;
  align-items: baseline;
  gap: clamp(12px, 3vw, 32px);
  min-width: 0;
}
.distance-total strong {
  color: var(--text-1);
  font-size: clamp(48px, 11vw, 128px);
  font-weight: 900;
  font-style: italic;
  line-height: 1;
  letter-spacing: -0.065em;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.distance-total strong :deep(.animated-number) {
  font-family: "Arial Black", Arial, sans-serif;
}
.distance-total > span {
  color: var(--overview-accent, var(--text-1));
  font-size: clamp(20px, 4vw, 44px);
  font-weight: 800;
  font-style: italic;
  text-transform: uppercase;
  transition: color 260ms ease;
}
.distance-stripes {
  display: flex;
  align-self: stretch;
  flex-shrink: 0;
  gap: 10px;
  width: clamp(64px, 16vw, 170px);
  padding: 0 14px;
}
.distance-stripes i {
  flex: 1;
  background: var(--overview-accent, var(--stripe-color));
  transform: skewX(-17deg);
  transition: background-color 260ms ease;
}
@media (prefers-reduced-motion: reduce) {
  .distance-total > span,
  .distance-stripes i {
    transition: none;
  }
}
.distance-stripes i:nth-child(1) {
  --stripe-color: var(--heatmap-running-2);
}
.distance-stripes i:nth-child(2) {
  --stripe-color: var(--heatmap-swimming-2);
}
.distance-stripes i:nth-child(3) {
  --stripe-color: var(--heatmap-strength-2);
}
.distance-details,
.month-overview dl,
.records-card dl {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
  margin: 0;
}
.distance-details {
  margin-top: 18px;
  padding-top: 12px;
  border-top: 1px solid var(--border-1);
}
.distance-details > div,
.month-overview dl > div,
.records-card dl > div {
  display: flex;
  flex-direction: column-reverse;
  justify-content: flex-end;
  gap: 4px;
  min-width: 0;
}
.distance-details dt,
.month-overview dt,
.records-card dt {
  color: var(--text-2);
  font-size: 11px;
}
.distance-details dt,
.month-overview dt,
.records-card dt {
  text-transform: uppercase;
}
.distance-details dd,
.month-overview dd,
.records-card dd {
  margin: 0;
  color: var(--text-1);
  font-size: clamp(18px, 2.6vw, 26px);
  font-weight: 700;
  font-style: italic;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
}
.month-overview {
  padding-top: 12px;
  border-top: 1px solid var(--border-1);
}
.month-heading {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
  text-transform: uppercase;
}
.month-heading h2 {
  font-size: 13px;
  font-weight: 700;
}
.month-overview strong {
  font-size: inherit;
  font-weight: inherit;
}
.month-overview small {
  font-size: 0.8em;
}
.overview-error {
  font-size: 12px;
  color: var(--text-2);
  margin-bottom: 24px;
}
.records-card small {
  font-size: 0.8em;
}
.records-card {
  margin-bottom: 24px;
  min-width: 0;
}
.records-card dl {
  margin-top: 8px;
}
.records-card dd {
  white-space: nowrap;
}
.public-heatmap :deep(.heatmap-plot) {
  margin: 8px 0 0;
}
.public-heatmap :deep(.heatmap-heading) {
  padding-right: 100px;
}
.public-heatmap :deep(.heatmap-years) {
  position: absolute;
  top: 4px;
  right: calc((100% - 100cqw) / 2);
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
@media (max-width: 600px) {
  .distance-hero {
    gap: 14px;
  }
  .distance-stripes {
    gap: 5px;
    padding: 0 6px;
  }
  .distance-details,
  .month-overview dl,
  .records-card dl {
    gap: 10px;
  }
  .distance-details dt,
  .month-overview dt,
  .records-card dt {
    font-size: 12px;
  }
}
.public-heatmap :deep(.heatmap-footer) {
  width: var(--heatmap-grid-width);
  max-width: 100%;
  margin: 16px 0 24px;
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
.distance-caption,
.records-card h2,
.public-list-heading h2,
.public-heatmap :deep(.heatmap-heading h2) {
  color: var(--text-2);
  font-size: clamp(11px, 1.8vw, 17px);
  font-style: italic;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
.public-heatmap :deep(.heatmap-heading) {
  height: 32px;
  padding: 4px 100px 4px 0;
}
.public-list-heading h2 {
  scroll-margin-top: 80px;
}
@media (max-width: 600px) {
  .public-heatmap :deep(.heatmap-heading) {
    padding-right: 100px;
  }
  .public-heatmap :deep(.heatmap-plot) {
    margin-right: 0;
  }
  .public-heatmap :deep(.heatmap-footer) {
    max-width: 100%;
    margin-right: 0;
  }
  .public-heatmap :deep(.heatmap-year-select) {
    position: absolute;
    right: 0;
  }
}
.public-pagination {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 8px;
  padding: 16px 0;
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
    padding: 16px 0;
  }
}
.public-activities {
  margin-top: 24px;
}
.public-activities .public-list-heading {
  padding-inline: 0;
}
.public-records ul {
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  gap: 14px 4px;
  list-style: none;
  padding: 4px 0 16px;
  margin: 0;
}
.public-record {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  gap: 2px;
  min-width: 0;
  font-size: 12px;
}
.public-track-preview {
  grid-column: 1 / -1;
  display: flex;
  width: 100%;
  aspect-ratio: 1;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius);
}
.public-track-preview :deep(.activity-thumbnail) {
  width: 100%;
  height: 100%;
}
.public-track-private {
  color: var(--text-3);
  opacity: 0.45;
}
.public-record-date {
  color: var(--text-2);
  font-size: 12px;
  line-height: 16px;
  font-variant-numeric: tabular-nums;
  text-align: center;
}
.public-record-metrics {
  display: flex;
  align-items: baseline;
  gap: 3px;
  font-size: 12px;
  line-height: 16px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  justify-content: center;
}
.public-distance strong {
  font-size: 12px;
  font-weight: 500;
}
.public-distance small {
  color: var(--text-2);
}
.public-distance small {
  font-size: 12px;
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
@media (max-width: 760px) {
  .public-records ul {
    grid-template-columns: repeat(8, minmax(0, 1fr));
  }
}
@media (max-width: 600px) {
  .public-home {
    padding: 0 20px 40px;
  }
  .sport-filter-label {
    display: none;
  }
  .public-records ul {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 16px 8px;
  }
  .public-activities {
    width: 100%;
  }
  .public-record-date {
    font-size: 12px;
    line-height: 14px;
  }
  .public-record-metrics {
    font-size: 12px;
    line-height: 14px;
  }
  .public-distance strong {
    font-size: 12px;
  }
  .public-distance small {
    font-size: 12px;
  }
}
</style>
