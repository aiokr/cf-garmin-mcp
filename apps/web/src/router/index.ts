import { createRouter, createWebHistory } from "vue-router";
import { useSession } from "../stores/session";
import Login from "../views/Login.vue";

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: "/",
      component: () => import("../views/PublicHome.vue"),
      meta: { public: true, title: "Activity Log" },
    },
    {
      path: "/dashboard",
      component: () => import("../views/Overview.vue"),
      meta: { title: "总览", eyebrow: "YOUR DAILY PULSE" },
    },
    {
      path: "/dashboard/login",
      component: Login,
      meta: { public: true, title: "登录" },
    },
    {
      path: "/dashboard/activities",
      component: () => import("../views/Activities.vue"),
      meta: { title: "运动记录", eyebrow: "EVERY MOVE COUNTS" },
    },
    {
      path: "/dashboard/health",
      component: () => import("../views/Trends.vue"),
      meta: { title: "健康趋势", eyebrow: "LISTEN TO YOUR BODY" },
    },
    {
      path: "/dashboard/training",
      component: () => import("../views/Trends.vue"),
      meta: { title: "训练状态", eyebrow: "FIND YOUR RHYTHM" },
    },
    {
      path: "/dashboard/activities/routes",
      component: () => import("../views/Routes.vue"),
      meta: { title: "路线总览", eyebrow: "YOUR ROUTES" },
    },
    {
      path: "/dashboard/activities/:id",
      component: () => import("../views/ActivityDetail.vue"),
      meta: { title: "活动详情" },
    },
    {
      path: "/dashboard/consent",
      component: () => import("../views/Consent.vue"),
      meta: { title: "应用授权" },
    },
    {
      path: "/dashboard/mcp-service",
      component: () => import("../views/McpService.vue"),
      meta: { title: "MCP 服务" },
    },
    {
      path: "/dashboard/settings",
      component: () => import("../views/Settings.vue"),
      meta: { title: "设置", eyebrow: "MAKE IT YOURS" },
    },
    { path: "/:pathMatch(.*)*", redirect: "/" },
  ],
});
router.beforeEach(async (to) => {
  if (to.path === "/") return true;
  const session = useSession();
  if (!session.ready) {
    try {
      await session.refresh();
    } catch {
      return to.path === "/dashboard/login" ? true : "/dashboard/login";
    }
  }
  if (!to.meta.public && !session.owner)
    return {
      path: "/dashboard/login",
      query: to.path === "/dashboard/consent" ? to.query : {},
    };
  if (to.path === "/dashboard/login" && session.owner && !to.query.sig)
    return "/dashboard";
});
