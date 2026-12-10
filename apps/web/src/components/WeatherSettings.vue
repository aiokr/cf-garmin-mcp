<script setup lang="ts">
import { onMounted, ref } from "vue";
import { Button } from "base-ui-vue";
import { api } from "../api";
import { useToasts } from "../stores/toasts";
const toasts = useToasts();
const host = ref(""),
  key = ref(""),
  enabled = ref(true),
  configured = ref(false),
  busy = ref(false);
async function load() {
  const data = await api<{
    api_host: string;
    enabled: boolean;
    configured: boolean;
  }>("/api/v1/settings/weather");
  host.value = data.api_host;
  enabled.value = data.configured ? data.enabled : true;
  configured.value = data.configured;
}
async function save() {
  busy.value = true;
  try {
    await api("/api/v1/settings/weather", {
      method: "PUT",
      body: JSON.stringify({
        api_host: host.value,
        api_key: key.value || undefined,
        enabled: enabled.value,
      }),
    });
    key.value = "";
    await load();
    toasts.add("天气绑定已保存，后续同步将自动补齐最近训练的天气", "success");
  } catch (e) {
    toasts.add(e instanceof Error ? e.message : "保存失败", "error");
  } finally {
    busy.value = false;
  }
}
async function disconnect() {
  busy.value = true;
  try {
    await api("/api/v1/settings/weather", { method: "DELETE" });
    key.value = "";
    await load();
    toasts.add("已解除绑定，已保存的训练天气仍可用于分析", "success");
  } catch (e) {
    toasts.add(e instanceof Error ? e.message : "解除失败", "error");
  } finally {
    busy.value = false;
  }
}
onMounted(() =>
  load().catch((e) =>
    toasts.add(e instanceof Error ? e.message : "加载天气设置失败", "error"),
  ),
);
</script>
<template>
  <div class="panel-heading">
    <h2 id="weather-heading">和风天气</h2>
    <span>{{ configured ? (enabled ? "已配置" : "已停用") : "未绑定" }}</span>
  </div>
  <p>
    自动同步时，按训练地点匹配开始时间附近的历史逐小时天气，保存温度、湿度、风向、风力和天气，作为训练分析依据。无地点的活动无法匹配。
  </p>
  <p>
    历史接口仅支持最近 10
    天，不含当天；当天训练将在后续同步中补齐。需要和风天气账号开通 GeoAPI
    和天气时光机权限，调用可能产生费用。
  </p>
  <form @submit.prevent="save">
    <label
      >API Host<input
        v-model.trim="host"
        required
        placeholder="控制台中的完整主机名（不含 https://）"
        autocomplete="off"
        :disabled="busy"
    /></label>
    <label
      >API Key<input
        v-model="key"
        type="password"
        :required="!configured"
        :placeholder="
          configured ? '留空保留已保存的 Key' : '填写和风天气 API Key'
        "
        autocomplete="new-password"
        :disabled="busy"
    /></label>
    <label class="checkbox-label"
      ><input
        v-model="enabled"
        type="checkbox"
        :disabled="busy"
      />同步训练天气</label
    >
    <div class="row-actions">
      <Button type="submit" class="button secondary" :disabled="busy"
        >保存绑定</Button
      ><Button
        v-if="configured"
        type="button"
        class="button secondary"
        :disabled="busy"
        @click="disconnect"
        >解除绑定</Button
      ><a
        href="https://dev.qweather.com/docs/"
        target="_blank"
        rel="noopener noreferrer"
        >开发者文档</a
      >
    </div>
  </form>
</template>
<style scoped>
p {
  color: var(--text-2);
  font-size: 13px;
  line-height: 1.7;
  margin-bottom: 12px;
}
form {
  max-width: 520px;
  margin-top: 24px;
}
label {
  display: block;
  margin-bottom: 18px;
  font-size: 13px;
}
input:not([type="checkbox"]) {
  width: 100%;
  margin-top: 8px;
}
.checkbox-label {
  display: flex;
}
.row-actions {
  flex-wrap: wrap;
}
a {
  font-size: 13px;
}
</style>
