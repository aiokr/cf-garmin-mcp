<script setup lang="ts">
import { useRoute } from "vue-router";
import { Button } from "base-ui-vue";
import type { Owner } from "../../../../packages/shared/src";
import Icon from "./Icon.vue";

defineProps<{ owner: Owner }>();
const emit = defineEmits<{ navigate: []; logout: []; close: [] }>();
const route = useRoute();
const navigation = [
  { path: "/dashboard", title: "总览", icon: "grid" },
  { path: "/dashboard/activities", title: "运动记录", icon: "activity" },
  { path: "/dashboard/health", title: "健康趋势", icon: "heart" },
  { path: "/dashboard/training", title: "训练状态", icon: "training" },
  { path: "/dashboard/mcp-service", title: "MCP 服务", icon: "link" },
  { path: "/dashboard/mcp-guide", title: "MCP 说明", icon: "book" },
  { path: "/dashboard/settings", title: "设置", icon: "settings" },
];
function isActive(path: string) {
  return path === "/dashboard"
    ? route.path === "/dashboard"
    : route.path === path || route.path.startsWith(path + "/");
}
</script>
<template>
  <div class="sidebar-top">
    <RouterLink to="/dashboard" class="brand" @click="emit('navigate')">
      CF-Garmin-MCP
    </RouterLink>
    <Button
      type="button"
      class="icon-button sidebar-close mobile-only"
      aria-label="关闭导航"
      @click="emit('close')"
    >
      <Icon name="close" :size="20" />
    </Button>
  </div>
  <nav class="sidebar-nav" aria-label="主导航">
    <RouterLink
      v-for="item in navigation"
      :key="item.path"
      :to="item.path"
      class="nav-link"
      :class="{ active: isActive(item.path) }"
      :aria-current="isActive(item.path) ? 'page' : undefined"
      @click="emit('navigate')"
    >
      <Icon :name="item.icon" :size="18" /><span>{{ item.title }}</span>
    </RouterLink>
    <RouterLink
      to="/"
      class="nav-link sidebar-home-link"
      @click="emit('navigate')"
    >
      <Icon name="home" :size="18" /><span>前往首页</span>
    </RouterLink>
  </nav>
  <div class="sidebar-bottom">
    <div class="owner-card">
      <div>
        <strong :title="owner.name">{{ owner.name }}</strong>
      </div>
      <Button class="icon-button" aria-label="退出登录" @click="emit('logout')">
        <Icon name="logout" :size="18" />
      </Button>
    </div>
  </div>
</template>
<style scoped>
.sidebar-home-link {
  margin-top: auto;
}
</style>
