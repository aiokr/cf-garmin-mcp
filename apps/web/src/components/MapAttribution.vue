<script setup lang="ts">
import type { TrackDisplay } from "../../../../packages/shared/src";
defineProps<{ source?: TrackDisplay["source"] }>();
</script>
<template>
  <div class="map-credit">
    <a
      href="https://www.openstreetmap.org/copyright"
      target="_blank"
      rel="noreferrer"
      >© OpenStreetMap contributors</a
    >
    <span
      v-if="source"
      class="size-1.5 shrink-0 rounded-full"
      :style="{ backgroundColor: source === 'DB' ? '#71afdd' : '#3fa97a' }"
      :title="source"
      :aria-label="`轨迹来源：${source}`"
      role="img"
    />
  </div>
</template>
<style scoped>
.map-credit {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--text-2);
  font-size: 11px;
  line-height: 1.5;
}
.map-credit a {
  color: inherit;
}
.map-credit a:hover {
  text-decoration: underline;
}
</style>
