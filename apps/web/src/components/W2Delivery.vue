<script setup lang="ts">
/**
 * The Delivery cell of the W-2 list. PAY-206: the channel, then how and when
 * the latest copy reached the employee, and what is still to do.
 */
import Tag from "primevue/tag";
import type { W2FiguresRow } from "../lib/api";
import { RECONSENT_TAG } from "../lib/w2-filing";

defineProps<{
  row: W2FiguresRow;
  text: string;
  isMuted: boolean;
  /** The note at the top names the employee. */
  isNamed: boolean;
  /** What is still to do; null: nothing. */
  todo: string | null;
}>();
</script>

<template>
  <div class="delivery">
    <!-- PAY-208 (S9): consentOutdated = paper until they agree again. -->
    <Tag v-if="row.consentOutdated" :value="RECONSENT_TAG" severity="warn" />
    <Tag
      v-else
      :value="row.consented ? 'electronic' : 'paper'"
      :severity="row.consented && !isNamed ? 'success' : 'secondary'"
    />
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
