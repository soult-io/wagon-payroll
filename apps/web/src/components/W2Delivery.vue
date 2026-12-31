<script setup lang="ts">
/**
 * The Delivery cell of the W-2 list. PAY-206: the channel, then how and when
 * the latest copy reached the employee, and what is still to do.
 */
import Tag from "primevue/tag";

defineProps<{
  /** electronic or paper. */
  channel: { value: string; severity: string };
  text: string;
  isMuted: boolean;
  /** What is still to do; null: nothing. */
  todo: string | null;
}>();
</script>

<template>
  <div class="delivery">
    <Tag :value="channel.value" :severity="channel.severity" />
    <span class="block" :class="{ muted: isMuted }">{{ text }}</span>
    <Tag v-if="todo" :value="todo" severity="warn" />
  </div>
</template>

<style scoped>
.delivery {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.25rem;
}
</style>
