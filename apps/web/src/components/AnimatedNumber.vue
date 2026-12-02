<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from "vue";
import { numeric } from "../lib/format";

const props = withDefaults(
  defineProps<{
    value?: number | null;
    loading?: boolean;
    format?: (value: number) => string;
  }>(),
  { value: 0, loading: false, format: numeric },
);
const displayed = ref(0);
let frame = 0;
watch(
  () => [props.value, props.loading] as const,
  ([value, loading]) => {
    cancelAnimationFrame(frame);
    const target = Number.isFinite(value) ? value! : 0;
    if (loading) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      displayed.value = target;
      return;
    }
    const start = displayed.value;
    const started = performance.now();
    function tick(now: number) {
      const progress = Math.min(1, (now - started) / 700);
      displayed.value = start + (target - start) * (1 - (1 - progress) ** 3);
      if (progress < 1) frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
  },
  { immediate: true },
);
onBeforeUnmount(() => cancelAnimationFrame(frame));
</script>
<template>
  <span class="animated-number" :class="{ 'is-loading': loading }">{{
    format(displayed)
  }}</span>
</template>
<style scoped>
.animated-number {
  display: inline-block;
  min-width: 1ch;
  white-space: nowrap;
  font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
  font-variant-numeric: lining-nums tabular-nums;
  font-kerning: none;
}
.is-loading {
  animation: number-loading 1.1s ease-in-out infinite alternate;
}
@keyframes number-loading {
  from {
    color: var(--neutral-200);
  }
  to {
    color: var(--neutral-500);
  }
}
@media (prefers-reduced-motion: reduce) {
  .is-loading {
    animation: none;
    color: var(--neutral-500);
  }
}
</style>
