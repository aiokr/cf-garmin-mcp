<script setup lang="ts">
import { Button } from "base-ui-vue";
import { Menu } from "@lucide/vue";
import Icon from "./Icon.vue";
import { onMounted, onBeforeUnmount, ref } from "vue";

defineProps<{
  title: string;
  sidebarOpen: boolean;
  dark: boolean;
  showRefresh: boolean;
  refreshDisabled: boolean;
  customContent?: boolean;
}>();
const emit = defineEmits<{
  "toggle-sidebar": [];
  "toggle-theme": [];
  refresh: [];
  resize: [height: number];
}>();
const header = ref<HTMLElement | null>(null);
let observer: ResizeObserver | undefined;
onMounted(() => {
  observer = new ResizeObserver(() => {
    if (header.value)
      emit("resize", header.value.getBoundingClientRect().height);
  });
  if (header.value) observer.observe(header.value);
});
onBeforeUnmount(() => observer?.disconnect());
</script>
<template>
  <header
    ref="header"
    class="topbar"
    :class="{ 'has-route-content': customContent }"
  >
    <div class="topbar-left">
      <button
        type="button"
        class="icon-button menu-button"
        :aria-label="sidebarOpen ? '收起侧边栏' : '展开侧边栏'"
        aria-controls="app-sidebar"
        :aria-expanded="sidebarOpen"
        @click="emit('toggle-sidebar')"
      >
        <Menu :size="20" aria-hidden="true" />
      </button>
    </div>
    <div id="route-header-content" class="route-header-content">
      <span v-if="!customContent" class="breadcrumb">{{ title }}</span>
    </div>
    <div class="topbar-actions">
      <div id="route-header-actions"></div>
      <Button
        v-if="showRefresh"
        type="button"
        class="icon-button"
        :aria-label="`刷新${title || '当前页面'}`"
        :title="`刷新${title || '当前页面'}`"
        :disabled="refreshDisabled"
        @click="emit('refresh')"
        ><Icon name="refresh"
      /></Button>
      <Button
        class="icon-button"
        :aria-label="dark ? '切换浅色主题' : '切换深色主题'"
        @click="emit('toggle-theme')"
        ><Icon :name="dark ? 'sun' : 'moon'"
      /></Button>
    </div>
  </header>
</template>

<style scoped>
#route-header-actions:empty {
  display: none;
}
.topbar {
  height: auto;
  min-height: 58px;
  display: grid;
  grid-template-columns: 32px minmax(0, 1fr) auto;
}
.route-header-content {
  min-width: 0;
}
@media (max-width: 800px) {
  .topbar {
    grid-template-columns: 44px minmax(0, 1fr) auto;
  }
  .has-route-content {
    padding-block: 7px;
    gap: 6px 12px;
  }
  .has-route-content .route-header-content {
    grid-column: 1 / -1;
    grid-row: 2;
  }
  .topbar-actions {
    grid-column: 3;
    grid-row: 1;
  }
}
</style>
