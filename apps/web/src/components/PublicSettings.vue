<script setup lang="ts">
import { ref, onMounted, defineAsyncComponent } from "vue";
import { api } from "../api";
import {
  publicSettingsSchema,
  type PublicSettings,
  type PrivacyZone,
} from "../../../../packages/shared/src";
const PrivacyLocationMap = defineAsyncComponent(
  () => import("./PrivacyLocationMap.vue"),
);
const settings = ref<PublicSettings>({
  publicTitle: "Activity Log",
  publishPace: true,
  publishHeartRate: false,
  publishTracks: false,
  privacyZones: [],
});
const ready = ref(false),
  busy = ref(false),
  message = ref(""),
  error = ref("");
const draft = ref({ name: "", latitude: 0, longitude: 0, radiusM: 200 });
const editing = ref<string | null>(null);
async function load() {
  error.value = "";
  try {
    settings.value = await api<PublicSettings>("/api/v1/settings/public");
    ready.value = true;
    const first = settings.value.privacyZones[0];
    if (first)
      draft.value = {
        name: "",
        latitude: first.latitude,
        longitude: first.longitude,
        radiusM: 200,
      };
  } catch {
    error.value = "无法读取公开设置，请重试。";
  }
}
onMounted(load);
function reset() {
  editing.value = null;
  draft.value.name = "";
}
function edit(zone: PrivacyZone) {
  editing.value = zone.id;
  draft.value = {
    name: zone.name,
    latitude: zone.latitude,
    longitude: zone.longitude,
    radiusM: zone.radiusM,
  };
}
function add() {
  error.value = "";
  message.value = "";
  const zone = { id: editing.value ?? crypto.randomUUID(), ...draft.value };
  const zones = editing.value
    ? settings.value.privacyZones.map((item) =>
        item.id === editing.value ? zone : item,
      )
    : [...settings.value.privacyZones, zone];
  const parsed = publicSettingsSchema.safeParse({
    ...settings.value,
    privacyZones: zones,
  });
  if (!parsed.success) {
    error.value =
      "请填写位置名称、有效经纬度和 50–5000 米半径，最多保存 20 个位置。";
    return;
  }
  settings.value = parsed.data;
  reset();
  message.value = "位置已加入待保存列表，请保存公开设置。";
}
async function save() {
  message.value = "";
  error.value = "";
  if (draft.value.name.trim() || editing.value) {
    error.value = "请先添加或更新正在编辑的位置，或取消编辑后保存。";
    return;
  }
  busy.value = true;
  try {
    await api("/api/v1/settings/public", {
      method: "PUT",
      body: JSON.stringify(settings.value),
    });
    message.value = "公开设置已保存。";
  } catch {
    error.value = "保存失败，请重试。";
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <section
    id="settings-public"
    tabindex="-1"
    class="settings-section"
    aria-labelledby="public-settings-heading"
  >
    <div class="panel-heading">
      <h2 id="public-settings-heading">公开主页与隐私</h2>
    </div>
    <div class="public-settings-body">
      <p v-if="!ready && !error" role="status">读取公开设置…</p>
      <button v-if="!ready && error" class="button secondary" @click="load">
        重试
      </button>
      <fieldset v-if="ready" :disabled="busy">
        <label class="public-title-field"
          >首页标题<input
            v-model="settings.publicTitle"
            maxlength="60"
            required
            placeholder="Activity Log"
        /></label>
        <label class="toggle-row"
          ><span>配速</span
          ><input
            v-model="settings.publishPace"
            type="checkbox"
            role="switch"
            aria-label="公开配速"
        /></label>
        <label class="toggle-row"
          ><span>心率</span
          ><input
            v-model="settings.publishHeartRate"
            type="checkbox"
            role="switch"
            aria-label="公开心率"
        /></label>
        <label class="toggle-row"
          ><span>轨迹</span
          ><input
            v-model="settings.publishTracks"
            type="checkbox"
            role="switch"
            aria-label="公开轨迹"
        /></label>
        <p class="hint">
          首页对访客和已登录用户使用相同的公开设置。开启轨迹时优先显示轨迹缩略图；无可公开轨迹且开启心率时显示心率圆环；两项都关闭时隐藏缩略图。
        </p>
        <h3>隐私位置</h3>
        <p class="hint">
          设置圆心和半径。仅裁掉落在隐私范围内的起点、终点连续路段；中途经过保留。位置名称和坐标仅自己可见，原始轨迹不修改。
        </p>
        <PrivacyLocationMap
          :latitude="draft.latitude"
          :longitude="draft.longitude"
          :radius-m="draft.radiusM"
          :zones="settings.privacyZones"
          @pick="
            (lat, lon) => {
              draft.latitude = lat;
              draft.longitude = lon;
            }
          "
        />
        <form class="zone-form" @submit.prevent="add">
          <label
            >位置名称<input
              v-model="draft.name"
              required
              maxlength="80"
              placeholder="例如：家、公司"
          /></label>
          <label
            >纬度<input
              v-model.number="draft.latitude"
              type="number"
              min="-90"
              max="90"
              step="any"
              required
          /></label>
          <label
            >经度<input
              v-model.number="draft.longitude"
              type="number"
              min="-180"
              max="180"
              step="any"
              required
          /></label>
          <label
            >半径（米）<input
              v-model.number="draft.radiusM"
              type="number"
              min="50"
              max="5000"
              step="any"
              required
          /></label>
          <div class="zone-actions">
            <button class="button secondary" type="submit">
              {{ editing ? "更新位置" : "添加位置" }}</button><button
              v-if="editing || draft.name"
              class="button secondary"
              type="button"
              @click="reset"
            >
              取消编辑
            </button>
          </div>
        </form>
        <ul class="zone-list">
          <li v-for="zone in settings.privacyZones" :key="zone.id">
            <div>
              <strong>{{ zone.name }}</strong><small
                >{{ zone.latitude.toFixed(5) }},
                {{ zone.longitude.toFixed(5) }} · {{ zone.radiusM }} 米</small
              >
            </div>
            <button class="button secondary" @click="edit(zone)">编辑</button
            ><button
              class="button secondary"
              @click="
                settings.privacyZones = settings.privacyZones.filter(
                  (item) => item.id !== zone.id,
                );
                reset();
                message = '';
              "
            >
              移除
            </button>
          </li>
        </ul>
        <button class="button primary" :disabled="busy" @click="save">
          {{ busy ? "保存中…" : "保存公开设置" }}
        </button>
      </fieldset>
      <p v-if="error" class="error-text" role="alert">{{ error }}</p>
      <p v-if="message" role="status">{{ message }}</p>
    </div>
  </section>
</template>
<style scoped>
.public-settings-body {
  padding: 0 24px 24px;
}
fieldset {
  border: 0;
  padding: 0;
  min-width: 0;
}
.toggle-row {
  display: flex;
  flex-direction: row;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  min-height: 52px;
  margin-bottom: 0;
  padding: 14px 0;
  border-bottom: 1px solid var(--border-1);
  font-size: 13px;
}
.public-title-field {
  display: grid;
  gap: 8px;
  margin: 16px 0;
  font-size: 13px;
}
.toggle-row input {
  appearance: none;
  flex-shrink: 0;
  width: 36px;
  height: 20px;
  margin: 0;
  padding: 2px;
  border: 1px solid var(--border-2);
  border-radius: 999px;
  background: var(--neutral-300);
  cursor: pointer;
  transition:
    background 160ms,
    border-color 160ms;
}
.toggle-row input::before {
  content: "";
  display: block;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #fff;
  transition: transform 160ms;
}
.toggle-row input:checked {
  background: var(--primary-500);
  border-color: var(--primary-500);
}
.toggle-row input:checked::before {
  transform: translateX(16px);
}
.toggle-row input:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}
@media (prefers-reduced-motion: reduce) {
  .toggle-row input,
  .toggle-row input::before {
    transition: none;
  }
}
h3 {
  margin: 24px 0 8px;
  font-size: 14px;
}
.hint {
  font-size: 12px;
  color: var(--text-2);
  margin: 12px 0;
  line-height: 1.7;
}
.zone-form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin: 16px 0;
}
.zone-form label {
  font-size: 12px;
  display: grid;
  gap: 6px;
}
.zone-actions {
  grid-column: 1 / -1;
  display: flex;
  gap: 8px;
}
.zone-list {
  list-style: none;
  padding: 0;
  margin: 16px 0;
}
.zone-list li {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 0;
  border-top: 1px solid var(--border-1);
}
.zone-list li > div {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.zone-list small {
  display: block;
  font-size: 11px;
  color: var(--text-2);
  margin-top: 4px;
}
p[role] {
  margin-top: 12px;
  font-size: 12px;
}
@media (max-width: 600px) {
  .zone-form {
    grid-template-columns: 1fr;
  }
  .public-settings-body {
    padding: 0 16px 20px;
  }
}
</style>
