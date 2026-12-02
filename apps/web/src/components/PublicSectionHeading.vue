<script setup lang="ts">
import { ref } from "vue";

const element = ref<HTMLHeadingElement | null>(null);
defineExpose({ element });
</script>

<template>
  <h2 ref="element" class="public-section-heading"><slot /></h2>
</template>

<style scoped>
.public-section-heading {
  position: relative;
  margin: 0;
  padding: 0 0 0 16px;
  color: var(--text-2);
  font-family: inherit;
  font-size: clamp(11px, 1.8vw, 17px);
  font-style: italic;
  font-weight: 700;
  line-height: 24px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  scroll-margin-top: 80px;
}
.public-section-heading::before {
  content: "";
  position: absolute;
  /* Stretch with the heading instead of resolving a separate lh unit. */
  inset-block: 0;
  left: 0;
  width: 6px;
  background-color: var(--overview-accent, #74859f);
  transform: skewX(-12deg);
  transition: background-color 260ms ease;
}
@media (prefers-reduced-motion: reduce) {
  .public-section-heading::before {
    transition: none;
  }
}
</style>
