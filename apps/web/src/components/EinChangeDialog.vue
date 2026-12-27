<script setup lang="ts">
/**
 * PAY-299 part 2, PAY-304: asked when a changed company EIN, name or address
 * touches W-2s already given out. The page sends the save first; the server's
 * 409 opens this window, with one section per question. Every string comes from
 * lib/ein-copy.ts and lib/company-change-copy.ts, and no EIN, name or address is
 * shown here, old or new.
 */
import { computed, nextTick, ref } from "vue";
import Button from "primevue/button";
import Dialog from "primevue/dialog";
import Message from "primevue/message";
import RadioButton from "primevue/radiobutton";
import { ApiError, adminSettingsApi, type CompanySaved } from "../lib/api";
import {
  type AskedInWindow,
  cannotSave,
  type CompanyAnswers,
  companyDialogContent,
  companyFailure,
  type CompanyQuestions,
  companyRefusal,
  type DialogClosed,
  einQuestions,
  employerReasons,
  isEinOnly,
  nothingToAsk,
  type ProfilePart,
} from "../lib/company-change-copy";
import { type CompanyPayload, type EinFailure, einReason, einRefusal } from "../lib/ein-copy";

const props = defineProps<{
  /** From the 409 that opened the dialog. */
  questions: CompanyQuestions;
  /** What the refused save sent; sent again with the reasons. */
  payload: CompanyPayload;
}>();

const visible = defineModel<boolean>("visible", { required: true });
const emit = defineEmits<{
  saved: [result: CompanySaved & AskedInWindow];
  closed: [how: DialogClosed];
  /** The dialog is gone from the page, for any reason. */
  hidden: [];
}>();

const current = ref(props.questions);
const answers = ref<CompanyAnswers>({});
const busy = ref(false);
const failure = ref<EinFailure | null>(null);
/** A save got no answer. From then on only Cancel and Try again are offered. */
const unsure = ref(false);
/** The profile changed meanwhile and nothing is left to ask: the window closes. */
const outdated = ref(false);
const errorBox = ref<HTMLElement | null>(null);
const body = ref<HTMLElement | null>(null);

const content = computed(() => companyDialogContent(current.value, answers.value));

/** For screen readers; emptied first, so that the same text is read again after the next choice. */
const status = ref("");

/** The results, or what to do about an answer that can't be saved. */
const followUp = () => body.value?.querySelector("[data-follow-up]") ?? null;

async function onChoice(part: ProfilePart, value: string): Promise<void> {
  const before = followUp();
  answers.value = { ...answers.value, [part]: value };
  status.value = "";
  await nextTick();
  const next = content.value.status;
  status.value =
    next === "shown" ? "What to do next is shown below the choices." : (next?.text ?? "");
  const guidance = body.value?.querySelector(`[data-testid="guidance-${part}"]`);
  const after = guidance ?? followUp();
  // With several questions the page only moves when something new appears.
  if (!guidance && after === before && !isEinOnly(current.value)) return;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  after?.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" });
}

function close(closedWith: DialogClosed["closedWith"]): void {
  if (busy.value) return;
  visible.value = false;
  emit("closed", {
    closedWith,
    unsure: unsure.value,
    drop: closedWith === "keep" ? cannotSave(current.value, answers.value) : [],
    einOnly: isEinOnly(current.value),
  });
}

/**
 * Follows a new 409. null: nothing to show, because the session ended
 * (lib/api.ts goes to the login page) or nothing is left to ask.
 */
function applyFailure(err: unknown): EinFailure | null {
  if (!(err instanceof ApiError)) return companyFailure(current.value, null, null);
  const refusal = einQuestions(einRefusal(err)) ?? companyRefusal(err);
  if (!refusal) return companyFailure(current.value, err.status, null, unsure.value);
  if (nothingToAsk(refusal)) {
    outdated.value = true;
    return null;
  }
  current.value = refusal;
  answers.value = {};
  status.value = "";
  // What is on file still isn't what was typed, so no earlier try went through.
  unsure.value = false;
  return companyFailure(refusal, err.status, err.code);
}

async function save(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  failure.value = null;
  const questions = current.value;
  try {
    const result = await adminSettingsApi.putCompany({
      ...props.payload,
      ...(questions.ein ? { einChangeReason: einReason(questions.ein.status) } : {}),
      ...employerReasons(questions, answers.value),
    });
    visible.value = false;
    emit("saved", { ...result, questions, answers: answers.value });
  } catch (err) {
    failure.value = applyFailure(err);
    if (failure.value?.kind === "retry") unsure.value = true;
    await nextTick();
    errorBox.value?.focus();
  } finally {
    busy.value = false;
  }
  if (outdated.value) close("changed");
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

    <div ref="body" class="stack ein-body">
      <div v-if="failure" ref="errorBox" tabindex="-1" data-testid="ein-error">
        <Message severity="error" :closable="false">{{ failure.text }}</Message>
      </div>

      <div
        v-for="section in content.sections"
        :key="section.id"
        :class="['stack', { 'ein-question': !!section.heading }]"
        :data-testid="`question-${section.id}`"
      >
        <h3 v-if="section.heading" :id="`question-${section.id}-title`" class="ein-subhead">{{ section.heading }}</h3>
        <div v-if="section.intro.length" :id="`question-${section.id}-intro`" class="stack">
          <p v-for="text in section.intro" :key="text">{{ text }}</p>
        </div>
        <div
          v-if="section.choices.length"
          role="radiogroup"
          :aria-labelledby="section.heading ? `question-${section.id}-title` : 'ein-dialog-title'"
          :aria-describedby="section.intro.length ? `question-${section.id}-intro` : undefined"
          aria-required="true"
        >
          <div v-for="c in section.choices" :key="c.value" class="ein-choice">
            <RadioButton
              :model-value="answers[section.id] ?? null"
              :name="`${section.id}Choice`"
              :input-id="`${section.id}-choice-${c.value}`"
              :value="c.value"
              :disabled="busy || unsure"
              @update:model-value="onChoice(section.id, c.value)"
            />
            <label :for="`${section.id}-choice-${c.value}`">
              <span>{{ c.label }}</span>
              <small v-if="c.help" class="muted">{{ c.help }}</small>
            </label>
          </div>
        </div>
        <div v-if="section.guidance.length" class="stack" data-follow-up :data-testid="`guidance-${section.id}`">
          <p v-for="text in section.guidance" :key="text">{{ text }}</p>
        </div>
      </div>
      <span class="visually-hidden" role="status">{{ status }}</span>

      <div v-if="content.parts.length" class="stack ein-results" data-follow-up data-testid="ein-follow-up">
        <template v-for="(part, i) in content.parts" :key="i">
          <p v-if="part.kind === 'text'">{{ part.text }}</p>
          <Message v-else-if="part.kind === 'warn'" severity="warn" :closable="false" role="note" aria-live="off">{{ part.text }}</Message>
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
      <div class="ein-footer">
        <p v-if="content.hint" class="muted">{{ content.hint }}</p>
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
              :severity="content.primary.warn ? 'warn' : undefined"
              :loading="busy"
              @click="save"
            />
            <Button v-else-if="content.primary" :label="content.primary.label" @click="close('keep')" />
          </template>
        </div>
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
/* The theme's message colours are too pale for text this long. */
.ein-body :deep(.p-message) {
  color: var(--p-text-color);
  /* Long words break instead of making the box wider than a small screen. */
  grid-template-columns: minmax(0, 1fr);
}
.ein-body :deep(.p-message-text) {
  min-width: 0;
}
.ein-question ~ .ein-question,
.ein-question ~ .ein-results {
  border-top: 1px solid var(--p-content-border-color);
  padding-top: 1rem;
}
.ein-footer {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  width: 100%;
}
.ein-footer p {
  margin: 0;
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
  flex-direction: column;
  justify-content: center;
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
