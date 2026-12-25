<script setup lang="ts">
/**
 * PAY-304: on the filing page, as long as the business name or address on file
 * is not the one the W-2/W-3 was filed with. Texts: lib/filed-employer-copy.ts.
 */
import Message from "primevue/message";
import type { FiledEmployerNote } from "../lib/filed-employer-copy";

defineProps<{ note: FiledEmployerNote }>();
</script>

<template>
  <Message
    class="filed-employer"
    severity="info"
    :closable="false"
    role="note"
    aria-live="off"
    data-testid="filed-employer-note"
  >
    <h4>{{ note.heading }}</h4>
    <p>{{ note.intro }}</p>
    <ul>
      <li v-for="item in note.items" :key="item.lead">
        <strong>{{ item.lead }}</strong> {{ item.text }}
      </li>
    </ul>
  </Message>
</template>

<style scoped>
/* The theme's message colours are too pale for text this long. */
.filed-employer {
  color: var(--p-text-color);
  overflow-wrap: anywhere;
}
.filed-employer h4,
.filed-employer p {
  margin: 0 0 0.5rem;
}
.filed-employer ul {
  margin: 0;
  padding-left: 1.25rem;
}
.filed-employer li + li {
  margin-top: 0.5rem;
}
</style>
