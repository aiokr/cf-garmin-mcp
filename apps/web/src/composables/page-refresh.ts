import {
  inject,
  onBeforeUnmount,
  onMounted,
  provide,
  ref,
  shallowRef,
  type InjectionKey,
  type ShallowRef,
} from "vue";

type PageRefresh = {
  disabled: () => boolean;
  run: () => Promise<void>;
};
const pageRefreshKey: InjectionKey<ShallowRef<PageRefresh | null>> =
  Symbol("page-refresh");

export function providePageRefresh() {
  const current = shallowRef<PageRefresh | null>(null);
  provide(pageRefreshKey, current);
  return current;
}

export function usePageRefresh(
  refresh: () => unknown | Promise<unknown>,
  disabled: () => boolean = () => false,
) {
  const current = inject(pageRefreshKey);
  if (!current) throw new Error("Page refresh requires MainLayout");
  const pending = ref(false);
  const action: PageRefresh = {
    disabled: () => pending.value || disabled(),
    async run() {
      if (action.disabled()) return;
      pending.value = true;
      try {
        await refresh();
      } finally {
        pending.value = false;
      }
    },
  };
  onMounted(() => {
    current.value = action;
  });
  onBeforeUnmount(() => {
    if (current.value === action) current.value = null;
  });
}
