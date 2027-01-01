<script setup lang="ts">
/** PAY-317: a statement the owner has to confirm in a W-2 window, with its help and error. */
import { computed } from "vue";
import Checkbox from "primevue/checkbox";

const props = defineProps<{
  /** Of the field; the help and the error get ids from it. */
  id: string;
  label: string;
  help?: string;
  /** null: nothing is wrong. */
  problem: string | null;
  disabled: boolean;
}>();
const checked = defineModel<boolean>({ required: true });

const describedBy = computed(
  () =>
    [props.help ? `${props.id}-help` : "", props.problem ? `${props.id}-error` : ""]
      .filter(Boolean)
      .join(" ") || undefined,
);
</script>

<template>
  <div>
    <div class="confirm">
      <Checkbox
        v-model="checked"
        binary
        :input-id="id"
        :disabled="disabled"
        :invalid="problem !== null"
        :pt="{ input: { 'aria-describedby': describedBy, 'aria-required': 'true' } }"
      />
      <label :for="id">{{ label }}</label>
    </div>
    <p v-if="help" :id="`${id}-help`" class="small">{{ help }}</p>
    <p v-if="problem" :id="`${id}-error`" class="problem">{{ problem }}</p>
  </div>
</template>

<style scoped>
.confirm {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.confirm label {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  min-height: 44px;
  cursor: pointer;
}
.problem {
  color: var(--p-red-700);
  font-weight: 600;
}
@media (prefers-color-scheme: dark) {
  .problem {
    color: var(--p-red-300);
  }
}
</style>
