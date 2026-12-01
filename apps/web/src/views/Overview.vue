<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from "vue";
import { Button } from "base-ui-vue";
import { useSession } from "../stores/session";
import { useConnections } from "../stores/connections";
import { useToasts } from "../stores/toasts";
import { api } from "../api";
import type { Dashboard } from "../../../../packages/shared/src";
import Icon from "../components/Icon.vue";
import EmptyState from "../components/EmptyState.vue";
import ActivityHeatmap from "../components/ActivityHeatmap.vue";
import ActivityTable from "../components/ActivityTable.vue";
import { numeric, relativeDate } from "../lib/format";
import { usePageRefresh } from "../composables/page-refresh";
const session = useSession();
const connections = useConnections();
const toasts = useToasts();
const data = ref<Dashboard | null>(null);
const loading = ref(true);
const refreshing = ref(false);
const syncing = ref(false);
const heatmapRevision = ref(0);
let timer: ReturnType<typeof setTimeout> | undefined;
const cards = computed(() => [
  {
    label: "今日步数",
    icon: "steps",
    unit: "步",
    tone: "blue",
    value: numeric(data.value?.metrics.steps),
  },
  {
    label: "日常距离",
    icon: "distance",
    unit: "km",
    tone: "warm",
    value: numeric(
      data.value?.metrics.distanceM == null
        ? null
        : data.value.metrics.distanceM / 1000,
      2,
    ),
  },
  {
    label: "睡眠时长",
    icon: "moon",
    unit: "小时",
    tone: "cold",
    value: numeric(
      data.value?.metrics.sleepSeconds == null
        ? null
        : data.value.metrics.sleepSeconds / 3600,
      1,
    ),
  },
  {
    label: "静息心率",
    icon: "heart",
    unit: "bpm",
    tone: "rose",
    value: numeric(data.value?.metrics.restingHr),
  },
]);
async function load() {
  refreshing.value = true;
  try {
    data.value = await api<Dashboard>("/api/v1/dashboard");
    heatmapRevision.value++;
    await connections.load();
    const runs = await api<{ items: { status: string }[] }>(
      "/api/v1/sync/runs",
    );
    const active = runs.items.some((run) =>
      ["queued", "running"].includes(run.status),
    );
    if (active) {
      clearTimeout(timer);
      timer = setTimeout(load, 10_000);
    }
  } catch (e) {
    toasts.add(e instanceof Error ? e.message : "加载失败。", "error");
  } finally {
    loading.value = false;
    refreshing.value = false;
  }
}
async function sync() {
  syncing.value = true;
  try {
    await api("/api/v1/sync", {
      method: "POST",
      body: JSON.stringify({ stream: "all" }),
    });
    toasts.add("同步已开始");
    await load();
  } catch (e) {
    toasts.add(e instanceof Error ? e.message : "同步失败", "error");
  } finally {
    syncing.value = false;
  }
}
usePageRefresh(load, () => loading.value || refreshing.value || syncing.value);
onMounted(load);
onBeforeUnmount(() => clearTimeout(timer));
</script>
<template>
  <div class="page-heading">
    <div>
      <span class="eyebrow">YOUR DAILY PULSE</span>
      <h1>{{ session.owner?.name }}，你好<span class="warm-dot">。</span></h1>
    </div>
    <div class="overview-actions">
      <div class="heading-actions">
        <Button
          v-if="connections.connected"
          class="button secondary"
          :disabled="syncing"
          @click="sync"
          ><Icon name="download" :size="16" />{{
            syncing ? "提交中…" : "同步 Garmin"
          }}</Button
        >
      </div>
      <p class="data-source">
        <span class="status-dot" />Garmin ·
        {{
          data?.freshness.lastSuccessfulSync
            ? `上次同步 ${new Date(data.freshness.lastSuccessfulSync).toLocaleString("zh-CN")}`
            : "尚未同步"
        }}<span v-if="data?.freshness.status === 'stale'"
          >· 数据可能已过期</span
        >
      </p>
    </div>
  </div>
  <section v-if="!connections.connected" class="welcome-banner">
    <div class="banner-symbol"><Icon name="link" :size="26" /></div>
    <div>
      <h2>连接 Garmin</h2>
      <p>查看运动、健康与训练数据。</p>
    </div>
    <RouterLink class="button primary" to="/dashboard/settings"
      >连接账号<Icon name="arrow" :size="17"
    /></RouterLink>
  </section>
  <section
    class="overview-card"
    aria-labelledby="daily-overview-title"
    :aria-busy="loading"
  >
    <div class="overview-card__header">
      <h2 id="daily-overview-title">今日概览</h2>
      <span>{{ loading ? "读取中" : data?.date || "暂无数据" }}</span>
    </div>
    <div class="overview-primary">
      <article v-for="card in cards" :key="card.label" class="overview-stat">
        <div class="metric-top">
          <span>{{ card.label }}</span><span :class="['metric-icon', card.tone]"
            ><Icon :name="card.icon" :size="19"
          /></span>
        </div>
        <div class="metric-value">
          {{ loading ? "…" : card.value }}<small>{{ card.unit }}</small>
        </div>
        <p v-if="!loading && card.value === '—'" class="overview-stat__hint">
          暂无数据
        </p>
      </article>
    </div>
    <div class="overview-details">
      <ActivityHeatmap
        v-if="data"
        class="overview-heatmap"
        :today="data.date"
        :refresh-key="heatmapRevision"
      />
      <section v-else class="overview-heatmap" aria-label="运动热力图">
        <p class="chart-empty">
          {{ loading ? "读取中…" : "暂时无法加载运动热力图" }}
        </p>
      </section>
      <section class="overview-recovery" aria-labelledby="recovery-title">
        <div class="panel-heading">
          <h2 id="recovery-title">恢复与训练</h2>
          <RouterLink to="/dashboard/training" class="text-link"
            >查看<Icon name="arrow" :size="16"
          /></RouterLink>
        </div>
        <div class="recovery-ring">
          <Icon name="training" :size="28" />
          <strong>{{ numeric(data?.latestReadiness?.value) }}</strong>
          <span>训练准备度</span>
        </div>
        <dl class="recovery-metrics">
          <div>
            <dt>最大摄氧量</dt>
            <dd>
              {{ numeric(data?.latestVo2max?.value, 1) }}
              <small
                v-if="data?.latestVo2max"
                :title="data.latestVo2max.date"
                >{{ relativeDate(data.latestVo2max.date, data.date) }}</small
              >
            </dd>
          </div>
          <div>
            <dt>训练负荷</dt>
            <dd>
              {{ numeric(data?.latestTrainingLoad?.value) }}
              <small
                v-if="data?.latestTrainingLoad"
                :title="data.latestTrainingLoad.date"
                >{{
                  relativeDate(data.latestTrainingLoad.date, data.date)
                }}</small
              >
            </dd>
          </div>
        </dl>
      </section>
    </div>
  </section>
  <section class="panel recent-panel">
    <div class="panel-heading">
      <h2>最近的运动</h2>
      <RouterLink class="text-link" to="/dashboard/activities"
        >全部记录 <Icon name="arrow" :size="16"
      /></RouterLink>
    </div>
    <ActivityTable
      v-if="data?.activities.length"
      :items="data.activities"
    /><EmptyState v-else icon="activity" title="暂无运动记录" description="" />
  </section>
</template>
<style scoped>
.overview-card {
  overflow: hidden;
  margin-bottom: 25px;
  border: 1px solid var(--border-1);
  border-radius: var(--radius);
  background: var(--background-1);
}
.overview-card__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  border-bottom: 1px solid var(--border-1);
  padding: 16px 24px;
}
.overview-card__header h2 {
  font-size: 14px;
  font-weight: 600;
}
.overview-card__header > span {
  color: var(--text-2);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.overview-primary {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 1px;
  background: var(--border-1);
}
.overview-stat {
  min-width: 0;
  padding: 20px 24px;
  background: var(--background-1);
}
.overview-stat .metric-icon {
  border-radius: var(--radius);
}
.overview-stat .metric-value {
  margin-bottom: 0;
  overflow-wrap: anywhere;
}
.overview-stat__hint {
  margin-top: 9px;
  color: var(--text-2);
  font-size: 10px;
}
.overview-details {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 260px;
  border-top: 1px solid var(--border-1);
}
.overview-heatmap,
.overview-recovery {
  min-width: 0;
}
.overview-recovery {
  border-left: 1px solid var(--border-1);
}
.overview-recovery h2 {
  font-size: 13px;
  font-weight: 600;
}
.recovery-metrics {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  margin: 0;
  padding: 4px 24px 24px;
  text-align: center;
}
.recovery-metrics dt {
  color: var(--text-2);
  font-size: 11px;
}
.recovery-metrics dd {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px 10px;
  margin: 5px 0 0;
  font-size: 20px;
  font-variant-numeric: tabular-nums;
}
.recovery-metrics small {
  color: var(--text-2);
  font-size: 10px;
}
@media (max-width: 800px) {
  .overview-primary {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .overview-card__header {
    padding: 16px;
  }
  .overview-stat {
    padding: 16px;
  }
  .overview-details {
    grid-template-columns: minmax(0, 1fr);
  }
  .overview-recovery {
    border-left: 0;
    border-top: 1px solid var(--border-1);
  }
  .recovery-metrics {
    gap: 16px;
    padding: 4px 16px 24px;
  }
  .recovery-metrics dd {
    font-size: 20px;
  }
}
.page-heading {
  flex-wrap: wrap;
}
.overview-actions {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  max-width: 100%;
  margin-left: auto;
}
.overview-actions .data-source {
  justify-content: flex-end;
  flex-wrap: wrap;
  margin: 8px 0 0;
  font-size: 10px;
}
.heading-actions .button {
  height: 36px;
  padding-block: 0;
  white-space: nowrap;
}
</style>
