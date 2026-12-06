<script setup lang="ts">
import type { ActivitySummary } from "../../../../packages/shared/src";
import { duration, numeric, sportName, pace } from "../lib/format";
import Icon from "./Icon.vue";
import ActivityThumbnail from "./ActivityThumbnail.vue";
defineProps<{ items: ActivitySummary[] }>();
</script>
<template>
  <div class="table-scroll">
    <table class="activity-table">
      <thead>
        <tr>
          <th><span class="sr-only">缩略图</span></th>
          <th>运动</th>
          <th>日期</th>
          <th>距离</th>
          <th>时长</th>
          <th>配速</th>
          <th>平均心率</th>
          <th><span class="sr-only">详情</span></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="item in items" :key="item.id">
          <td>
            <RouterLink
              :to="`/dashboard/activities/${item.id}`"
              :aria-label="`查看${item.name}`"
            >
              <ActivityThumbnail
                :id="item.id"
                :name="item.name"
                :revision="item.synced_at"
              />
            </RouterLink>
          </td>
          <td>
            <RouterLink
              :to="`/dashboard/activities/${item.id}`"
              class="activity-title"
              >{{ item.name }}</RouterLink><small>{{
              sportName(item.sport_type)
            }}</small>
          </td>
          <td>{{ item.local_date }}</td>
          <td>
            {{
              numeric(
                item.distance_m === null ? null : item.distance_m / 1000,
                2,
              )
            }}
            <small>km</small>
          </td>
          <td>{{ duration(item.duration_s) }}</td>
          <td>{{ pace(item.avg_speed_mps) }} <small>/km</small></td>
          <td>{{ numeric(item.avg_hr) }} <small>bpm</small></td>
          <td>
            <RouterLink
              :to="`/dashboard/activities/${item.id}`"
              :aria-label="`查看${item.name}`"
              ><Icon name="arrow" :size="16"
            /></RouterLink>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
tbody td {
  padding-block: 0;
}
th:first-child,
td:first-child {
  width: 80px;
  padding: 0 0 0 8px;
}
td:first-child > a {
  display: flex;
}
</style>
