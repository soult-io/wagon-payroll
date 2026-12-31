<script setup lang="ts">
/**
 * PAY-317: the frame of the two windows about a W-2 as it was filed: title,
 * content, buttons, and a line that only a screen reader says.
 */
import { ref } from "vue";
import Dialog from "primevue/dialog";

const props = defineProps<{
  heading: string;
  /** A request is out: the window can't be closed. */
  locked: boolean;
  status: string;
}>();
const visible = defineModel<boolean>("visible", { required: true });
const emit = defineEmits<{
  hidden: [];
  /** Open, and the title has the focus. */
  entered: [];
}>();

const passThrough = {
  root: { "aria-labelledby": "as-filed-title" },
  transition: { onAfterEnter: () => emit("entered") },
};

const title = ref<HTMLElement | null>(null);
function close(): void {
  if (!props.locked) visible.value = false;
}
defineExpose({ focusTitle: () => title.value?.focus() });
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    :closable="!locked"
    :close-on-escape="!locked"
    :style="{ width: 'min(36rem, 95vw)' }"
    :pt="passThrough"
    @update:visible="close"
    @after-hide="emit('hidden')"
  >
    <template #header>
      <h2 id="as-filed-title" ref="title" tabindex="-1" autofocus class="title">{{ heading }}</h2>
    </template>
    <div class="stack body"><slot /></div>
    <template #footer>
      <div class="buttons"><slot name="buttons" /></div>
      <span class="only-spoken" role="status">{{ status }}</span>
    </template>
  </Dialog>
</template>

<style scoped>
.title {
  margin: 0;
  font-size: 1.15rem;
  overflow-wrap: anywhere;
}
.title:focus {
  outline: none;
}
.body {
  overflow-wrap: anywhere;
}
.body :deep(:is(p, ol, dl, dd)) {
  margin: 0;
}
.body :deep(ol) {
  padding-left: 1.5rem;
}
.body :deep(li + li),
.body :deep(.p-message p + p) {
  margin-top: 0.5rem;
}
/* The theme's message colours are too pale for text this long. */
.body :deep(.p-message) {
  color: var(--p-text-color);
  /* It would still be growing when it gets the focus or is scrolled to. */
  animation: none;
  transition: none;
}
.buttons {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
  width: 100%;
  padding-top: 1rem;
  border-top: 1px solid var(--p-content-border-color);
}
.only-spoken {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
/* Phones: full-width buttons, the main one on top. */
@media (max-width: 575px) {
  .buttons {
    flex-direction: column-reverse;
  }
  .buttons :deep(.p-button) {
    width: 100%;
    min-height: 44px;
  }
}
</style>
