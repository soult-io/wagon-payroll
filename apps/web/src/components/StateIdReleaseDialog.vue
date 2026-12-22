<script setup lang="ts">
/**
 * PAY-222 part 2: confirm before W-2s go out with a state's account number
 * left blank. Every string comes from lib/w2-state-release.ts. After an error
 * the page must reload its list, but only once the owner closes the dialog:
 * the reload removes the dialog from the page.
 */
import { nextTick, ref, watch } from "vue";
import Button from "primevue/button";
import Dialog from "primevue/dialog";
import Message from "primevue/message";
import { ApiError, adminFilingsApi, type W2ReleaseResult } from "../lib/api";
import {
  RELEASE_FINAL_TEXT,
  RELEASE_NEXT_TEXT,
  type ReleaseDialogContent,
  releaseFailure,
  releaseLeadText,
} from "../lib/w2-state-release";

const props = defineProps<{
  content: ReleaseDialogContent;
  state: string;
  year: number;
}>();

const visible = defineModel<boolean>("visible", { required: true });
const emit = defineEmits<{
  released: [result: W2ReleaseResult];
  /** Closed after an error: the page's list may be out of date. */
  closedAfterError: [];
  /** Fully closed without an error. */
  cancelled: [];
}>();

const busy = ref(false);
const failure = ref<ReturnType<typeof releaseFailure> | null>(null);
const errorBox = ref<HTMLElement | null>(null);
let sent = false;

watch(visible, (open) => {
  if (!open) return;
  failure.value = null;
  sent = false;
});

/** Cancel, Close, Escape and the close icon. */
function close(): void {
  if (busy.value) return;
  visible.value = false;
  if (failure.value) emit("closedAfterError");
}

function onHidden(): void {
  if (!sent && !failure.value) emit("cancelled");
}

async function submit(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  failure.value = null;
  try {
    const result = await adminFilingsApi.w2ReleaseStateId(props.year, props.state);
    sent = true;
    visible.value = false;
    emit("released", result);
  } catch (err) {
    // A 401 goes to the login page (lib/api.ts).
    if (err instanceof ApiError && err.status === 401) return;
    const code = err instanceof ApiError && err.status === 409 ? err.code : null;
    failure.value = releaseFailure(code, props.state, props.year);
    await nextTick();
    errorBox.value?.focus();
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    :closable="!busy"
    :close-on-escape="!busy"
    :style="{ width: 'min(36rem, 95vw)' }"
    :pt="{ root: { 'aria-labelledby': 'release-dialog-title' } }"
    @update:visible="close"
    @after-hide="onHidden"
  >
    <template #header>
      <h2 id="release-dialog-title" tabindex="-1" autofocus class="release-title">{{ content.title }}</h2>
    </template>

    <div class="stack release-body">
      <div v-if="failure" ref="errorBox" tabindex="-1" data-testid="release-error">
        <Message severity="error" :closable="false">{{ failure.text }}</Message>
      </div>

      <p>{{ releaseLeadText(state) }}</p>

      <div v-if="content.ready">
        <p class="release-subhead">{{ content.ready.heading }}</p>
        <ul>
          <li v-for="(item, i) in content.ready.items" :key="i">{{ item }}</li>
        </ul>
      </div>
      <p v-else-if="content.noneReady">{{ content.noneReady }}</p>

      <div v-if="content.held">
        <p class="release-subhead">{{ content.held.heading }}</p>
        <ul>
          <li v-for="(item, i) in content.held.items" :key="i">{{ item }}</li>
        </ul>
        <p v-if="content.held.note" class="release-note">{{ content.held.note }}</p>
      </div>

      <ul v-if="content.bullets.length">
        <li v-for="(bullet, i) in content.bullets" :key="i">{{ bullet }}</li>
      </ul>

      <p>{{ RELEASE_NEXT_TEXT }}</p>
      <p>{{ RELEASE_FINAL_TEXT }}</p>
    </div>

    <template #footer>
      <div class="release-actions">
        <Button
          v-if="failure && !failure.retry"
          label="Close"
          severity="secondary"
          @click="close"
        />
        <template v-else>
          <Button label="Cancel" text severity="secondary" :disabled="busy" @click="close" />
          <Button
            v-if="failure"
            label="Try again"
            icon="pi pi-refresh"
            severity="warn"
            @click="submit"
          />
          <Button
            v-else
            :label="busy ? content.busyLabel : content.confirmLabel"
            icon="pi pi-send"
            severity="warn"
            :loading="busy"
            @click="submit"
          />
        </template>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.release-title {
  margin: 0;
  font-size: 1.15rem;
}
.release-title:focus {
  outline: none;
}
.release-body {
  overflow-wrap: anywhere;
}
.release-body p,
.release-body ul {
  margin: 0;
}
.release-body ul {
  padding-left: 1.25rem;
}
.release-body li + li {
  margin-top: 0.35rem;
}
.release-body .release-subhead {
  font-weight: 600;
  margin-bottom: 0.25rem;
}
.release-body .release-note {
  margin-top: 0.5rem;
}
.release-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
  width: 100%;
}
/* Phones: full-width buttons, the confirm button on top. */
@media (max-width: 575px) {
  .release-actions {
    flex-direction: column-reverse;
  }
}
</style>
