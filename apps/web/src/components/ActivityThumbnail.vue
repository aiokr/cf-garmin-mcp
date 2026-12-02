<script setup lang="ts">
import { ref, watch } from "vue";
const props = defineProps<{
  id: string;
  name: string;
  revision?: string;
  src?: string;
}>();
const failed = ref(false);
watch(
  () => [props.id, props.revision, props.src],
  () => {
    failed.value = false;
  },
);
</script>

<template>
  <span class="activity-thumbnail">
    <img
      v-if="!failed"
      :key="`${id}:${revision}`"
      :src="
        src ??
        `/api/v1/activities/${encodeURIComponent(id)}/thumbnail.svg?v=6-${encodeURIComponent(revision ?? '')}`
      "
      :alt="name"
      width="256"
      height="256"
      loading="lazy"
      decoding="async"
      @error="failed = true"
    />
    <span
      v-else
      class="thumbnail-unavailable"
      role="img"
      :aria-label="`${name}缩略图暂不可用`"
      >—</span
    >
  </span>
</template>

<style scoped>
.activity-thumbnail {
  display: inline-flex;
  width: 72px;
  height: 72px;
  max-width: 72px;
  max-height: 72px;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
}
img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.thumbnail-unavailable {
  color: var(--text-3);
}
</style>
