import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { api } from "../api";
import type {
  ProviderStatus,
  SecondaryStatus,
} from "../../../../packages/shared/src";
export type ConnectionSummary = {
  id: string;
  region: string;
  auth_type: string;
  display_name: string | null;
  status: string;
  last_verified_at: string | null;
  last_synced_at: string | null;
  last_error_code: string | null;
};
export const useConnections = defineStore("connections", () => {
  const provider = ref<ProviderStatus | null>(null);
  const secondary = ref<SecondaryStatus | null>(null);
  const items = ref<ConnectionSummary[]>([]);
  const connected = computed(() =>
    items.value.find((row) => row.status === "connected"),
  );
  async function load() {
    const data = await api<{
      provider: ProviderStatus;
      secondary: SecondaryStatus;
      connections: ConnectionSummary[];
    }>("/api/v1/connections");
    provider.value = data.provider;
    secondary.value = data.secondary;
    items.value = data.connections;
  }
  function clear() {
    provider.value = null;
    secondary.value = null;
    items.value = [];
  }
  return { provider, secondary, items, connected, load, clear };
});
