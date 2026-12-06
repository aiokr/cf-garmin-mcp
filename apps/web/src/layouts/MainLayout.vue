<script setup lang="ts">
import Header from "../components/Header.vue";
import Sidebar from "../components/Sidebar.vue";
import Icon from "../components/Icon.vue";
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useSession } from "../stores/session";
import { useConnections } from "../stores/connections";
import { useToasts } from "../stores/toasts";
import { providePageRefresh } from "../composables/page-refresh";
import { api } from "../api";
const publicTitle = ref("Activity Log");

const route = useRoute();
watch(
  () => route.path,
  async (path) => {
    document.documentElement.lang = path === "/" ? "en" : "zh-CN";
    if (path !== "/") return;
    document.title = publicTitle.value;
    try {
      publicTitle.value = (
        await api<{ title: string }>("/api/public/appearance")
      ).title;
      if (route.path === "/") document.title = publicTitle.value;
    } catch {
      publicTitle.value = "Activity Log";
    }
  },
  { immediate: true },
);
const router = useRouter();
const session = useSession();
watch(
  () => route.path,
  (path) => {
    if (path === "/" && !session.ready)
      void session.refresh().catch(() => undefined);
  },
  { immediate: true },
);
const connections = useConnections();
const toasts = useToasts();
const pageRefresh = providePageRefresh();
const headerHeight = ref(58);
watch(
  () => session.owner?.id,
  (id) => {
    if (id) connections.load().catch(() => undefined);
    else connections.clear();
  },
  { immediate: true },
);
const dark = ref(
  localStorage.getItem("theme") === "dark" ||
    (!localStorage.getItem("theme") &&
      matchMedia("(prefers-color-scheme: dark)").matches),
);
function applyTheme() {
  document.documentElement.dataset.theme = dark.value ? "dark" : "light";
}
applyTheme();
function toggleTheme() {
  dark.value = !dark.value;
  localStorage.setItem("theme", dark.value ? "dark" : "light");
  applyTheme();
}
const mobileQuery = matchMedia("(max-width: 800px)");
const isMobile = ref(mobileQuery.matches);
const sidebarOpen = ref(!isMobile.value);
const sidebar = ref<HTMLElement | null>(null);
const drawerOpen = computed(
  () =>
    isMobile.value &&
    sidebarOpen.value &&
    !!session.owner &&
    route.path.startsWith("/dashboard") &&
    route.path !== "/dashboard/login",
);
function focusMenu() {
  document.querySelector<HTMLButtonElement>(".menu-button")?.focus();
}
async function closeSidebar() {
  sidebarOpen.value = false;
  await nextTick();
  focusMenu();
}
async function toggleSidebar() {
  if (sidebarOpen.value) return closeSidebar();
  sidebarOpen.value = true;
  await nextTick();
  if (isMobile.value)
    sidebar.value?.querySelector<HTMLElement>("a[href], button")?.focus();
}
async function updateViewport() {
  isMobile.value = mobileQuery.matches;
  sidebarOpen.value = !isMobile.value;
  await nextTick();
  if (isMobile.value && sidebar.value?.contains(document.activeElement))
    focusMenu();
}
mobileQuery.addEventListener("change", updateViewport);
watch(
  () => route.fullPath,
  async () => {
    if (!isMobile.value || !sidebarOpen.value) return;
    sidebarOpen.value = false;
    await nextTick();
    document.getElementById("main")?.focus();
  },
);
async function onNavigate() {
  if (isMobile.value) {
    sidebarOpen.value = false;
    await nextTick();
    document.getElementById("main")?.focus();
  }
}
function trapFocus(event: KeyboardEvent) {
  if (!drawerOpen.value) return;
  const items = Array.from(
    sidebar.value?.querySelectorAll<HTMLElement>("button, a[href]") ?? [],
  ).filter(
    (item) => item.getClientRects().length && !item.hasAttribute("disabled"),
  );
  const first = items[0];
  const last = items[items.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first?.focus();
  }
}
watch(drawerOpen, (open, _, onCleanup) => {
  if (!open) return;
  const overflow = document.body.style.overflow;
  const notifications = document.querySelector<HTMLElement>(".toast-viewport");
  const notificationsInert = notifications?.inert;
  document.body.style.overflow = "hidden";
  if (notifications) notifications.inert = true;
  onCleanup(() => {
    document.body.style.overflow = overflow;
    if (notifications) notifications.inert = notificationsInert ?? false;
  });
});
onBeforeUnmount(() =>
  mobileQuery.removeEventListener("change", updateViewport),
);
async function logout() {
  try {
    await session.signOut();
    await router.push("/dashboard/login");
  } catch {
    toasts.add("退出失败，请重试。", "error");
  }
}
</script>
<template>
  <a class="skip-link" href="#main" :inert="drawerOpen">{{
    route.path === "/" ? "Skip to main content" : "跳转到主要内容"
  }}</a>
  <div
    v-if="
      session.owner &&
      route.path.startsWith('/dashboard') &&
      route.path !== '/dashboard/login'
    "
    class="app-shell"
    :style="{ '--topbar-height': `${headerHeight}px` }"
    :class="{ 'is-sidebar-open': sidebarOpen }"
  >
    <aside
      id="app-sidebar"
      ref="sidebar"
      class="sidebar"
      :inert="!sidebarOpen"
      :role="drawerOpen ? 'dialog' : undefined"
      :aria-modal="drawerOpen ? true : undefined"
      aria-label="主导航侧栏"
      @keydown.esc.stop.prevent="closeSidebar"
      @keydown.tab="trapFocus"
    >
      <Sidebar
        :owner="session.owner"
        @navigate="onNavigate"
        @logout="logout"
        @close="closeSidebar"
      />
    </aside>
    <div
      v-if="drawerOpen"
      class="sidebar-backdrop"
      aria-hidden="true"
      @click="closeSidebar"
    />
    <div class="main-column" :inert="drawerOpen">
      <Header
        :custom-content="route.meta.header === 'custom'"
        @resize="headerHeight = $event"
        :title="String(route.meta.title || '')"
        :sidebar-open="sidebarOpen"
        :dark="dark"
        :show-refresh="!!pageRefresh"
        :refresh-disabled="pageRefresh?.disabled() ?? true"
        @refresh="pageRefresh?.run()"
        @toggle-sidebar="toggleSidebar"
        @toggle-theme="toggleTheme"
      />
      <main
        id="main"
        class="page"
        :class="{ 'page-flush': route.meta.fullWidth }"
        tabindex="-1"
      >
        <slot />
      </main>
    </div>
  </div>
  <main
    v-else
    id="main"
    :class="{ 'public-page': route.path === '/' }"
    tabindex="-1"
  >
    <div v-if="route.path === '/'" class="public-toolbar">
      <span class="brand">{{ publicTitle }}</span>
      <div class="public-toolbar-actions">
        <RouterLink
          v-if="session.owner"
          class="icon-button public-dashboard-link"
          to="/dashboard"
        >
          <span>Dashboard</span>
        </RouterLink>
        <button
          class="icon-button public-theme-toggle"
          type="button"
          :aria-label="dark ? 'Switch to light theme' : 'Switch to dark theme'"
          @click="toggleTheme"
        >
          <Icon :name="dark ? 'sun' : 'moon'" :size="18" />
        </button>
      </div>
    </div>
    <slot />
  </main>
</template>
<style scoped>
.page.page-flush {
  width: 100%;
  max-width: none;
  margin: 0;
  padding: 0;
}
.public-page {
  container-type: inline-size;
}
.public-toolbar {
  width: calc(100% - 112px);
  max-width: 1200px;
  margin: 0 auto;
  padding: 24px 0;
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.public-toolbar-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 4px;
}
.public-toolbar-actions .icon-button {
  border: 0;
  border-radius: 0;
  background: var(--neutral-200);
  color: var(--neutral-800);
  transform: skewX(-12deg);
  transition:
    background-color 200ms ease,
    color 200ms ease;
}
.public-toolbar-actions .icon-button:hover {
  background: var(--neutral-600);
  color: #fff;
}
[data-theme="dark"] .public-toolbar-actions .icon-button {
  background: var(--neutral-700);
  color: var(--neutral-100);
}
[data-theme="dark"] .public-toolbar-actions .icon-button:hover {
  background: var(--neutral-600);
  color: #fff;
}
.public-toolbar-actions .icon-button > span,
.public-toolbar-actions .icon-button :deep(svg) {
  transform: skewX(12deg);
}
.public-theme-toggle {
  width: 38px;
}
.public-dashboard-link {
  width: auto;
  padding: 0 12px;
  font-size: 11px;
  font-weight: 550;
}
@media (max-width: 1000px) {
  .public-toolbar {
    width: 100%;
    max-width: 960px;
    padding-inline: 28px;
  }
}
@media (max-width: 600px) {
  .public-toolbar {
    padding: 20px;
    flex-wrap: wrap;
    gap: 16px;
  }
}
</style>
