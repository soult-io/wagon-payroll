<script setup lang="ts">
/**
 * PAY-303: what saving a recomputed worksheet does to the W-2s of a filed year.
 * It shows while the figures load and also when none of the totals changes: the
 * changes of two employees can cancel each other out. Texts: lib/w2-filing.ts.
 */
import Message from "primevue/message";
import type { recomputeW2Warning } from "../lib/w2-filing";

defineProps<{ warning: ReturnType<typeof recomputeW2Warning> }>();
</script>

<template>
  <Message
    class="recompute-warning dark-text"
    severity="warn"
    :closable="false"
    role="note"
    aria-live="off"
    data-testid="recompute-w2-warning"
  >
    <p><strong>{{ warning.heading }}</strong></p>
    <p v-for="text in warning.texts" :key="text">{{ text }}</p>
  </Message>
</template>

<style scoped>
/* The theme's warn orange on pale yellow is about 2.3:1, too pale for text this long. */
.recompute-warning {
  color: var(--p-text-color);
  overflow-wrap: anywhere;
}
.recompute-warning p {
  margin: 0 0 0.5rem;
}
.recompute-warning p:last-child {
  margin-bottom: 0;
}
</style>
