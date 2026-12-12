import { defineStore } from "pinia";
import { ref } from "vue";

export type ActivityView = "calendar" | "list" | "map";
const storageKey = "activity-view";

function isView(value: unknown): value is ActivityView {
  return value === "calendar" || value === "list" || value === "map";
}

export const useActivityView = defineStore("activity-view", () => {
  const view = ref<ActivityView>("calendar");
  try {
    const saved = localStorage.getItem(storageKey);
    if (isView(saved)) view.value = saved;
  } catch {
    // Browser storage may be disabled. Pinia still retains the session preference.
  }

  function select(value: unknown) {
    if (!isView(value) || value === view.value) return;
    view.value = value;
    try {
      localStorage.setItem(storageKey, value);
    } catch {
      // Keep the selected view even when storage is unavailable.
    }
  }

  return { view, select };
});
