<script setup lang="ts">
/**
 * PAY-299 part 2: asked when a changed company EIN would correct W-2s already
 * given out. The page sends the save first; the server's 409 opens this dialog
 * and only it compares the numbers. Every string comes from lib/ein-copy.ts,
 * and no EIN is shown here, typed or masked.
 */
import { computed, nextTick, ref } from "vue";
import Button from "primevue/button";
import Dialog from "primevue/dialog";
import Message from "primevue/message";
import RadioButton from "primevue/radiobutton";
import { ApiError, adminSettingsApi, type CompanyProfile } from "../lib/api";
import {
  type CompanyPayload,
  type EinChoice,
  type EinFailure,
  type EinState,
  einDialogContent,
  einFailure,
  einReason,
  einRefusal,
} from "../lib/ein-copy";

const props = defineProps<{
  /** From the 409 that opened the dialog. */
  state: EinState;
  /** What the refused save sent; sent again with the reason. */
  payload: CompanyPayload;
}>();

const visible = defineModel<boolean>("visible", { required: true });
const emit = defineEmits<{
  saved: [result: { company: CompanyProfile; einChanged: boolean; before: EinState }];
  /** `unsure`: a save got no clear answer, so it may have gone through. */
  closed: [how: { closedWith: "cancel" | "keep"; unsure: boolean }];
  /** The dialog is gone from the page, for any reason. */
  hidden: [];
}>();

const current = ref(props.state);
const choice = ref<EinChoice | null>(null);
const busy = ref(false);
const failure = ref<EinFailure | null>(null);
/** A save got no answer. From then on only Cancel and Try again are offered. */
const unsure = ref(false);
const errorBox = ref<HTMLElement | null>(null);
const followUp = ref<HTMLElement | null>(null);

const content = computed(() => einDialogContent(current.value, choice.value));

async function onChoice(): Promise<void> {
  failure.value = null;
  await nextTick();
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  followUp.value?.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" });
}

function close(closedWith: "cancel" | "keep"): void {
  if (busy.value) return;
  visible.value = false;
  emit("closed", { closedWith, unsure: unsure.value });
}

/** Follows a new 409; null when the session ended: lib/api.ts goes to the login page. */
function applyFailure(err: unknown): EinFailure | null {
  if (!(err instanceof ApiError)) return einFailure(null, null);
  const refusal = einRefusal(err);
  if (!refusal) return einFailure(err.status, null, unsure.value);
  current.value = refusal;
  choice.value = null;
  // The server still has another EIN, so no earlier try went through.
  unsure.value = false;
  return einFailure(err.status, err.code);
}

async function save(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  failure.value = null;
  try {
    const result = await adminSettingsApi.putCompany({
      ...props.payload,
      einChangeReason: einReason(current.value.einStatus),
    });
    visible.value = false;
    emit("saved", { ...result, before: current.value });
  } catch (err) {
    failure.value = applyFailure(err);
    if (failure.value?.kind === "retry") unsure.value = true;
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
    :pt="{ root: { 'aria-labelledby': 'ein-dialog-title' } }"
    @update:visible="close('cancel')"
    @after-hide="emit('hidden')"
  >
    <template #header>
      <h2 id="ein-dialog-title" tabindex="-1" autofocus class="ein-title">{{ content.title }}</h2>
    </template>

    <div class="stack ein-body">
      <div v-if="failure" ref="errorBox" tabindex="-1" data-testid="ein-error">
        <Message severity="error" :closable="false">{{ failure.text }}</Message>
      </div>

      <p v-if="content.intro" id="ein-dialog-intro">{{ content.intro }}</p>

      <div
        v-if="content.choices.length"
        role="radiogroup"
        aria-labelledby="ein-dialog-title"
        aria-describedby="ein-dialog-intro"
        aria-required="true"
      >
        <div v-for="c in content.choices" :key="c.value" class="ein-choice">
          <RadioButton
            v-model="choice"
            name="einChoice"
            :input-id="`ein-choice-${c.value}`"
            :value="c.value"
            :disabled="busy || unsure"
            @update:model-value="onChoice"
          />
          <label :for="`ein-choice-${c.value}`">{{ c.label }}</label>
        </div>
      </div>
      <span class="visually-hidden" role="status">{{
        choice ? "What to do next is shown below the choices." : ""
      }}</span>

      <div v-if="content.parts.length" ref="followUp" class="stack" data-testid="ein-follow-up">
        <template v-for="(part, i) in content.parts" :key="i">
          <p v-if="part.kind === 'text'">{{ part.text }}</p>
          <Message v-else-if="part.kind === 'warn'" severity="warn" :closable="false">{{ part.text }}</Message>
          <div v-else>
            <h3 class="ein-subhead">{{ part.heading }}</h3>
            <ul>
              <li v-for="(item, k) in part.items" :key="k">{{ item }}</li>
            </ul>
          </div>
        </template>
      </div>
    </div>

    <template #footer>
      <div class="ein-actions">
        <Button
          v-if="failure?.kind === 'stop'"
          label="Close"
          severity="secondary"
          @click="close('cancel')"
        />
        <template v-else>
          <Button
            v-if="content.cancel"
            label="Cancel"
            text
            severity="secondary"
            :disabled="busy"
            @click="close('cancel')"
          />
          <Button
            v-if="failure?.kind === 'retry'"
            label="Try again"
            icon="pi pi-refresh"
            severity="warn"
            @click="save"
          />
          <Button
            v-else-if="content.primary?.action === 'save'"
            :label="busy ? 'Saving…' : content.primary.label"
            icon="pi pi-save"
            severity="warn"
            :loading="busy"
            @click="save"
          />
          <Button v-else-if="content.primary" :label="content.primary.label" @click="close('keep')" />
        </template>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.ein-title {
  margin: 0;
  font-size: 1.15rem;
}
.ein-title:focus {
  outline: none;
}
.ein-body {
  overflow-wrap: anywhere;
}
.ein-body p,
.ein-body ul {
  margin: 0;
}
.ein-body ul {
  padding-left: 1.25rem;
}
.ein-body li + li {
  margin-top: 0.35rem;
}
.ein-body .ein-subhead {
  font-size: 1rem;
  font-weight: 600;
  margin: 0 0 0.25rem;
}
.ein-choice {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.ein-choice label {
  flex: 1;
  display: flex;
  align-items: center;
  min-height: 44px;
  cursor: pointer;
}
.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.ein-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
  width: 100%;
}
/* Phones: full-width buttons, the save button on top. */
@media (max-width: 575px) {
  .ein-actions {
    flex-direction: column-reverse;
  }
  .ein-actions :deep(.p-button) {
    min-height: 44px;
  }
}
</style>
