<script setup lang="ts">
/**
 * PAY-304 item 2: steps 2 and 3 of "Mark as filed": what was on the W-2s sent
 * to SSA, and the answers once more. It sends and keeps nothing: the page
 * holds the answers and the buttons. Every string comes from
 * lib/filing-questions.ts; EINs are masked.
 */
import { computed, nextTick, ref } from "vue";
import Message from "primevue/message";
import RadioButton from "primevue/radiobutton";
import {
  answerBoxB,
  BOX_B_QUESTION,
  type Box15,
  type BoxB,
  box15Choices,
  box15Guidance,
  box15Help,
  box15Question,
  boxBChoices,
  boxBGuidance,
  boxBHelp,
  CHECK_LEAD,
  type Choice,
  COPY_D_LINK,
  checkBothText,
  type FilingAnswers,
  type FilingAsk,
  type Guidance,
  onlineWarning,
  openQuestionError,
  openQuestions,
  questionLead,
  sentAnswers,
  statusText,
  summaryRows,
} from "../lib/filing-questions";
import MaskedText from "./MaskedText.vue";

const props = defineProps<{
  step: "questions" | "check";
  ask: FilingAsk;
  year: number;
  /** YYYY-MM-DD */
  filedOn: string;
  method: { value: string; label: string };
  reference: string;
  /** A Copy D to compare all nine digits with; null when there is none. */
  copyDUrl: string | null;
  error: string | null;
}>();
const answers = defineModel<FilingAnswers>("answers", { required: true });

interface Question {
  /** "ein" or a state code. */
  id: string;
  title: string;
  help: string[];
  choices: Choice<string>[];
  answer: string | null;
  guidance: Guidance | null;
  warning: string | null;
}

const questions = computed<Question[]>(() => {
  const { ein, box15 } = answers.value;
  const { einMasked, states } = props.ask;
  const boxB: Question = {
    id: "ein",
    title: BOX_B_QUESTION,
    help: boxBHelp(props.copyDUrl !== null),
    choices: boxBChoices(einMasked),
    answer: ein,
    guidance: boxBGuidance(ein),
    warning: onlineWarning(ein, props.method),
  };
  if (ein === null || ein === "unsure") return [boxB];
  const perState = [...states].sort().map((state): Question => {
    const answer = box15[state];
    return {
      id: state,
      title: box15Question(state),
      help: [box15Help(props.year, state)],
      choices: box15Choices(ein, einMasked),
      answer: answer ?? null,
      guidance: box15Guidance({ ein, answer, state, einMasked, year: props.year }),
      warning: checkBothText(ein, answer, state),
    };
  });
  return [boxB, ...perState];
});

const summary = computed(() => {
  const sent = sentAnswers(answers.value, props.ask);
  const { filedOn, reference } = props;
  return sent ? summaryRows({ filedOn, method: props.method.label, reference, sent }) : [];
});

/** Continue was selected with these questions open. */
const missed = ref<string[]>([]);
/** Said to a screen reader, because the focus stays on the choice. */
const status = ref("");

const inputId = (question: string, value: string) => `filing-${question}-${value}`;
const describedBy = (id: string) =>
  missed.value.includes(id) ? `filing-help-${id} filing-missed-${id}` : `filing-help-${id}`;

function statusAfter(id: string, count: number): string {
  const q = questions.value.find((x) => x.id === id);
  return statusText({
    question: questions.value.length > count,
    guidance: Boolean(q?.guidance),
    warning: Boolean(q?.warning),
  });
}

async function choose(id: string, value: string): Promise<void> {
  const count = questions.value.length;
  answers.value =
    id === "ein"
      ? answerBoxB(answers.value, value as BoxB, props.ask.einMasked)
      : { ...answers.value, box15: { ...answers.value.box15, [id]: value as Box15 } };
  missed.value = missed.value.filter((x) => x !== id);
  // Emptied first: the same sentence again would not be read out.
  status.value = "";
  await nextTick();
  status.value = statusAfter(id, count);
  const next = questions.value.length > count ? questions.value[1]?.id : undefined;
  const shown =
    document.getElementById(`filing-more-${id}`) ??
    (next ? document.getElementById(`filing-question-${next}`) : null);
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  shown?.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" });
}

/** True when every question has an answer; else says which are open and goes to the first. */
async function checkAnswered(): Promise<boolean> {
  missed.value = openQuestions(answers.value, props.ask);
  const [first] = missed.value;
  if (first === undefined) return true;
  await nextTick();
  const choice = questions.value.find((q) => q.id === first)?.choices[0];
  if (choice) document.getElementById(inputId(first, choice.value))?.focus();
  return false;
}

const errorBox = ref<HTMLElement | null>(null);
async function focusError(): Promise<void> {
  await nextTick();
  errorBox.value?.focus();
}

defineExpose({ checkAnswered, focusError });
</script>

<template>
  <div class="stack filing-questions">
    <div v-if="error" ref="errorBox" tabindex="-1" data-testid="filing-questions-error">
      <Message severity="error" :closable="false">{{ error }}</Message>
    </div>

    <div v-if="step === 'questions'" class="stack" data-testid="filing-questions">
      <p v-for="text in questionLead(year, filedOn)" :key="text">{{ text }}</p>
      <section v-for="q in questions" :id="`filing-question-${q.id}`" :key="q.id" class="stack">
        <h3 :id="`filing-title-${q.id}`">{{ q.title }}</h3>
        <div :id="`filing-help-${q.id}`" class="stack muted small">
          <p v-for="text in q.help" :key="text">{{ text }}</p>
        </div>
        <p v-if="q.id === 'ein' && copyDUrl" class="small">
          <a :href="copyDUrl" target="_blank" rel="noopener">{{ COPY_D_LINK }}</a>
        </p>
        <p v-if="missed.includes(q.id)" :id="`filing-missed-${q.id}`" class="missed">
          {{ openQuestionError(q.id) }}
        </p>
        <div
          role="radiogroup"
          :aria-labelledby="`filing-title-${q.id}`"
          :aria-describedby="describedBy(q.id)"
          aria-required="true"
          :aria-invalid="missed.includes(q.id) || undefined"
          :data-testid="`question-${q.id}`"
        >
          <div v-for="c in q.choices" :key="c.value" class="choice">
            <RadioButton
              :model-value="q.answer"
              :name="`filing-${q.id}`"
              :input-id="inputId(q.id, c.value)"
              :value="c.value"
              @update:model-value="choose(q.id, c.value)"
            />
            <label :for="inputId(q.id, c.value)">
              <span><MaskedText :text="c.label" />{{ " " }}<span v-if="c.detail" class="detail">{{ c.detail }}</span></span>
            </label>
          </div>
        </div>
        <div v-if="q.guidance || q.warning" :id="`filing-more-${q.id}`" class="stack">
          <Message
            v-if="q.guidance"
            severity="info"
            :closable="false"
            :pt="{ root: { role: 'note', 'aria-live': 'off' } }"
            :data-testid="`guidance-${q.id}`"
          >
            <p>
              <template v-if="q.guidance.bold"><strong>{{ q.guidance.bold }}</strong>{{ " " }}</template>{{ q.guidance.lead }}
            </p>
            <ul>
              <li v-for="item in q.guidance.items" :key="item.bold">
                <strong><MaskedText :text="item.bold" /></strong>{{ ` ${item.text}` }}
              </li>
            </ul>
          </Message>
          <Message
            v-if="q.warning"
            severity="warn"
            :closable="false"
            :pt="{ root: { role: 'note', 'aria-live': 'off' } }"
          >
            {{ q.warning }}
          </Message>
        </div>
      </section>
      <span class="visually-hidden" role="status">{{ status }}</span>
    </div>

    <div v-else class="stack" data-testid="filing-check">
      <p>{{ CHECK_LEAD }}</p>
      <dl>
        <div v-for="row in summary" :key="row.label">
          <dt>{{ row.label }}</dt>
          <dd><MaskedText :text="row.value" /></dd>
        </div>
      </dl>
    </div>
  </div>
</template>

<style scoped>
.filing-questions {
  overflow-wrap: anywhere;
}
.filing-questions p,
.filing-questions ul,
.filing-questions dl,
.filing-questions dd {
  margin: 0;
}
.filing-questions ul {
  padding-left: 1.25rem;
  margin-top: 0.5rem;
}
.filing-questions li + li {
  margin-top: 0.5rem;
}
/* The theme's message colours are too pale for text this long. */
.filing-questions :deep(.p-message) {
  color: var(--p-text-color);
  /* It would still be growing when choose() scrolls it into view. */
  animation: none;
  transition: none;
}
.filing-questions h3 {
  font-size: 1rem;
  font-weight: 600;
  margin: 0.5rem 0 0;
}
.choice {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.choice label {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  min-height: 44px;
  cursor: pointer;
}
.detail {
  display: block;
  font-size: 0.875rem;
  opacity: 0.8;
}
.missed {
  color: var(--p-red-700, #b91c1c);
  font-weight: 600;
}
dl > div {
  padding: 0.5rem 0;
  border-bottom: 1px solid var(--p-content-border-color, #e2e8f0);
}
dt {
  font-weight: 600;
}
.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
