<script setup lang="ts">
import { onMounted, ref } from "vue";
import { Button } from "base-ui-vue";
import { api } from "../api";
import { useToasts } from "../stores/toasts";
const toasts = useToasts();
const host = ref(""),
  key = ref(""),
  configured = ref(false),
  paused = ref(false),
  busy = ref(false);
async function load() {
  const data = await api<{
    api_host: string;
    configured: boolean;
    enabled: boolean;
  }>("/api/v1/settings/weather");
  host.value = data.api_host;
  configured.value = data.configured;
  paused.value = data.configured && !data.enabled;
}
async function save() {
  busy.value = true;
  try {
    await api("/api/v1/settings/weather", {
      method: "PUT",
      body: JSON.stringify({
        api_host: host.value,
        api_key: key.value || undefined,
      }),
    });
    key.value = "";
    await load();
    toasts.add("天气已绑定", "success");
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
    toasts.add("已解除绑定", "success");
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
    <span>{{ paused ? "已暂停" : configured ? "已绑定" : "未绑定" }}</span>
  </div>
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
    <div class="row-actions">
      <Button type="submit" class="button secondary" :disabled="busy">{{
        paused ? "保存并启用" : "保存绑定"
      }}</Button><Button
        v-if="configured"
        type="button"
        class="button secondary"
        :disabled="busy"
        @click="disconnect"
        >解除绑定</Button
      >
    </div>
  </form>
</template>
<style scoped>
form {
  max-width: 520px;
  margin-top: 24px;
}
label {
  display: block;
  margin-bottom: 18px;
  font-size: 13px;
}
input {
  width: 100%;
  margin-top: 8px;
}
.row-actions {
  flex-wrap: wrap;
}
</style>
