<script setup lang="ts">
/**
 * PAY-304: a text with masked numbers in it ("••••1234"). The dots are for the
 * eye; a screen reader gets the digits.
 */
import { computed } from "vue";
import { type Piece, pieces } from "../lib/filed-ein-copy";

const props = defineProps<{ text: string | Piece[] }>();
const parts = computed(() => (typeof props.text === "string" ? pieces(props.text) : props.text));
</script>

<template>
  <template v-for="(p, i) in parts" :key="i"
    ><template v-if="typeof p === 'string'">{{ p }}</template
    ><template v-else
      ><span class="masked" aria-hidden="true">{{ p.mask }}</span
      ><span class="spoken">{{ p.spoken }}</span></template
    ></template
  >
</template>

<style scoped>
.masked {
  white-space: nowrap;
}
.spoken {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
