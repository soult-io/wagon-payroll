<script setup lang="ts">
/**
 * PAY-317: one question of the "Print W-2 as filed" window, with what its
 * answer leads to. The window keeps the answers; texts: lib/w2-as-filed-print.ts.
 */
import { computed } from "vue";
import Message from "primevue/message";
import RadioButton from "primevue/radiobutton";
import { type Answer, CHOOSE_ANSWER_TEXT, type PrintQuestion } from "../lib/w2-as-filed-print";

const props = defineProps<{
  question: PrintQuestion;
  /** The main button was selected with this question open. */
  isMissed: boolean;
  disabled: boolean;
}>();
const answer = defineModel<Answer | undefined>("answer", { required: true });

const id = (part: string) => `as-filed-${part}-${props.question.id}`;
const guidance = computed(() =>
  answer.value === undefined ? undefined : props.question.guidance[answer.value],
);
const describedBy = computed(() => {
  const { list, shown, help } = props.question;
  const ids = [
    list.length > 0 ? id("list") : "",
    shown.length > 0 ? id("shown") : "",
    help === null ? "" : id("help"),
    props.isMissed ? id("missed") : "",
  ];
  return ids.filter(Boolean).join(" ") || undefined;
});
</script>

<template>
  <section class="stack question">
    <p v-if="question.before">{{ question.before }}</p>
    <h3 :id="id('title')">{{ question.title }}</h3>
    <ul v-if="question.list.length" :id="id('list')">
      <li v-for="item in question.list" :key="item">{{ item }}</li>
    </ul>
    <p v-if="question.shown.length" :id="id('shown')" class="shown">
      <span v-for="(line, i) in question.shown" :key="i">{{ `${line} ` }}</span>
    </p>
    <p v-if="question.help" :id="id('help')" class="small">{{ question.help }}</p>
    <p v-if="isMissed" :id="id('missed')" class="missed">{{ CHOOSE_ANSWER_TEXT }}</p>
    <div
      role="radiogroup"
      :aria-labelledby="id('title')"
      :aria-describedby="describedBy"
      aria-required="true"
      :aria-invalid="isMissed || undefined"
      :data-testid="`as-filed-question-${question.id}`"
    >
      <div v-for="c in question.choices" :key="c.value" class="choice">
        <RadioButton
          v-model="answer"
          :name="id('answer')"
          :input-id="id(c.value)"
          :value="c.value"
          :disabled="disabled"
        />
        <label :for="id(c.value)">{{ c.label }}</label>
      </div>
    </div>
    <Message
      v-if="guidance"
      :id="id('guidance')"
      :severity="answer === 'yes' ? 'info' : 'warn'"
      :closable="false"
      role="note"
      aria-live="off"
    >
      {{ guidance }}
    </Message>
  </section>
</template>

<style scoped>
.question {
  gap: 0.5rem;
}
.question p,
.question ul {
  margin: 0;
}
.question ul {
  padding-left: 1.25rem;
}
.question h3 {
  font-size: 1rem;
  font-weight: 600;
  margin: 0;
}
.shown {
  padding-left: 0.75rem;
  border-left: 3px solid var(--p-content-border-color);
}
.shown span {
  display: block;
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
.missed {
  color: var(--p-red-700);
  font-weight: 600;
}
@media (prefers-color-scheme: dark) {
  .missed {
    color: var(--p-red-300);
  }
}
/* The theme's message colours are too pale for text this long. */
.question :deep(.p-message) {
  color: var(--p-text-color);
  /* It would still be growing when the window scrolls to it. */
  animation: none;
  transition: none;
}
</style>
