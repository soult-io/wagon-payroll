<script setup lang="ts">
/**
 * PAY-208 ((j)(5)(ii)): the employees whose "your W-2 is ready" email failed.
 * PAY-317: with the buttons of those who have no row in the W-2 list.
 */
import Message from "primevue/message";
import type { AsFiledRequest } from "../composables/useAsFiledW2s";
import type { OwnCopyAction } from "../lib/w2-own-copy-rows";
import W2TopPerson from "./W2TopPerson.vue";

defineProps<{ texts: string[]; people: OwnCopyAction[]; year: number }>();
const emit = defineEmits<{ open: [request: AsFiledRequest] }>();
</script>

<template>
  <Message
    class="undelivered-notices"
    severity="warn"
    :closable="false"
    data-testid="w2-undelivered-notices"
  >
    <p v-for="text in texts" :key="text">{{ text }}</p>
    <W2TopPerson
      v-for="own in people"
      :key="own.entry.employeeId"
      class="person"
      :legal-name="own.entry.legalName"
      :employee-id="own.entry.employeeId"
      :year="year"
      :actions="undefined"
      :own="own"
      @open="(request) => emit('open', request)"
    />
  </Message>
</template>

<style scoped>
/* The theme's message colours are too pale for text this long. */
.undelivered-notices {
  color: var(--p-text-color);
}
.undelivered-notices p {
  margin: 0;
}
.undelivered-notices p + p {
  margin-top: 0.5rem;
}
.person {
  margin-top: 1rem;
}
</style>
