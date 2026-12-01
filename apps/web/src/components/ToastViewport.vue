<script setup lang="ts">
import ToastItem from "./ToastItem.vue";
import { useToasts } from "../stores/toasts";
const toasts = useToasts();
defineProps<{ english?: boolean }>();
</script>
<template>
  <Teleport to="body">
    <ol class="toast-viewport" :aria-label="english ? 'Notifications' : '通知'">
      <TransitionGroup name="toast">
        <ToastItem
          v-for="toast in toasts.items.value"
          :key="toast.id"
          :toast="toast"
          :english="english"
          @dismiss="toasts.dismiss"
        />
      </TransitionGroup>
    </ol>
  </Teleport>
</template>
