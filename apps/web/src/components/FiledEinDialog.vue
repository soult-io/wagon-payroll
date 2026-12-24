<script setup lang="ts">
/**
 * PAY-304: stays open after a W-2/W-3 was recorded with another EIN than the
 * one on file now, or with answers about what was sent. It sends nothing. Every string comes from
 * lib/filed-ein-copy.ts; EINs are masked.
 */
import Button from "primevue/button";
import Dialog from "primevue/dialog";
import Message from "primevue/message";
import type { FiledEinContent } from "../lib/filed-ein-copy";
import MaskedText from "./MaskedText.vue";

defineProps<{ content: FiledEinContent }>();
const visible = defineModel<boolean>("visible", { required: true });
/** The dialog is gone from the page. */
const emit = defineEmits<{ hidden: [] }>();
</script>

<template>
  <Dialog
    v-model:visible="visible"
    modal
    :closable="false"
    close-on-escape
    :style="{ width: 'min(36rem, 95vw)' }"
    :pt="{
      root: { 'aria-labelledby': 'filed-ein-title', 'aria-describedby': 'filed-ein-lead' },
      content: {
        tabindex: '0',
        role: 'group',
        'aria-labelledby': 'filed-ein-title',
        'data-testid': 'filed-ein-dialog-body',
      },
    }"
    @after-hide="emit('hidden')"
  >
    <template #header>
      <h2 id="filed-ein-title" tabindex="-1" autofocus class="filed-ein-title">{{ content.title }}</h2>
    </template>

    <div class="stack filed-ein-body">
      <div id="filed-ein-lead" class="stack">
        <p v-for="(parts, i) in content.lead" :key="i"><MaskedText :text="parts" /></p>
      </div>
      <div>
        <h3 class="filed-ein-subhead">{{ content.subheading }}</h3>
        <ul>
          <li v-for="(item, i) in content.items" :key="i">
            <strong><MaskedText :text="item.bold" /></strong>{{ " " }}<MaskedText :text="item.text" />
          </li>
        </ul>
      </div>
      <p v-if="content.closing">{{ content.closing }}</p>
      <div v-for="note in content.notes" :key="note.heading" class="stack">
        <h3 class="filed-ein-subhead">{{ note.heading }}</h3>
        <p v-for="text in note.paragraphs" :key="text">{{ text }}</p>
      </div>
      <Message v-if="content.uploadFailed" severity="warn" :closable="false" :pt="{ root: { role: 'note', 'aria-live': 'off' } }">{{ content.uploadFailed }}</Message>
    </div>

    <template #footer>
      <div class="filed-ein-footer">
        <Button label="Close" class="filed-ein-close" @click="visible = false" />
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.filed-ein-title {
  margin: 0;
  font-size: 1.15rem;
}
.filed-ein-title:focus {
  outline: none;
}
.filed-ein-body {
  overflow-wrap: anywhere;
}
.filed-ein-body p,
.filed-ein-body ul {
  margin: 0;
}
.filed-ein-body ul {
  padding-left: 1.25rem;
}
.filed-ein-body li + li {
  margin-top: 0.5rem;
}
.filed-ein-body :deep(.p-message) {
  color: var(--p-text-color);
}
.filed-ein-body .filed-ein-subhead + p {
  margin-top: -1rem;
}
.filed-ein-subhead {
  font-size: 1rem;
  font-weight: 600;
  margin: 0 0 0.25rem;
}
.filed-ein-footer {
  display: flex;
  justify-content: flex-end;
  width: 100%;
  padding-top: 1rem;
  border-top: 1px solid var(--p-content-border-color);
}
@media (max-width: 575px) {
  .filed-ein-close {
    width: 100%;
    min-height: 44px;
  }
}
</style>
