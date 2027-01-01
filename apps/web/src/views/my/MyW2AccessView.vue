<script setup lang="ts">
/**
 * PAY-217: the one screen of a former employee (GET /api/me access
 * "w2_only"). 26 CFR 31.6051-1(j)(6): a W-2 given online stays available
 * through October 15 of the next year (or 90 days after a corrected W-2 is
 * posted, when later), even after the job ends. The list holds only the
 * years given online whose window is still open (server-computed); no
 * payslips, profile or consent. A corrected W-2 is posted here too and
 * labelled CORRECTED (the IMPORTANT mail says a paper copy is coming; the
 * footer says how to ask for paper). PAY-317: a year for which the employer
 * recorded a paper W-2 of their own says so.
 */
import { computed, onMounted, ref } from "vue";
import Message from "primevue/message";
import PageHeader from "../../components/PageHeader.vue";
import { type FormerW2Info, type MyOwnCopy, type MyW2Year, myW2Api } from "../../lib/api";
import { addressLine } from "@payroll/shared";
import { myW2Rows, paperTexts } from "../../lib/my-w2-paper";
import { myW2NotReadyText } from "../../lib/w2-issues";
import { myW2HelpLines } from "../../lib/w2-filing";
import { useDates } from "../../composables/useDates";
import { useAuthStore } from "../../stores/auth";
import { pinia } from "../../stores/pinia";

const auth = useAuthStore(pinia);
const { longDate } = useDates();

const loading = ref(true);
const loadError = ref(false);
const w2s = ref<MyW2Year[]>([]);
/** PAY-317: the years for which the employer recorded a paper W-2. */
const paperW2s = ref<MyOwnCopy[]>([]);
const former = ref<FormerW2Info | null>(null);

const company = computed(() => former.value?.companyName || "your former employer");
const title = computed(() =>
  former.value?.companyName ? `Your W-2s from ${former.value.companyName}` : "Your W-2s",
);
const contact = computed(() => former.value?.contact ?? null);
/** Every year of both lists; `texts`: about a paper W-2, if one is on record. */
const rows = computed(() =>
  myW2Rows(w2s.value, paperW2s.value).map((row) => ({
    ...row,
    texts: paperTexts(row, former.value?.companyName, longDate),
  })),
);

/** "{year} W-2 (CORRECTED)" when the W-2 replaces one with other figures. */
function w2Label(w2: MyW2Year): string {
  return w2.corrected ? `${w2.year} W-2 (CORRECTED)` : `${w2.year} W-2`;
}

onMounted(async () => {
  try {
    const out = await myW2Api.list();
    w2s.value = out.w2s;
    paperW2s.value = out.ownCopyGiven ?? [];
    former.value = out.former ?? null;
  } catch {
    loadError.value = true;
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <div class="page">
    <PageHeader :title="title" />

    <div class="card stack">
      <p style="margin: 0">
        Your job with {{ company }} has ended. You can still sign in here to download the W-2s
        {{ company }} gave you online<template v-if="auth.w2AccessThrough"
          >, through {{ longDate(auth.w2AccessThrough) }}</template
        >.
      </p>

      <Message v-if="loadError" severity="error" :closable="false">
        We couldn't load your W-2s. Refresh the page to try again.
      </Message>
      <p v-else-if="loading" class="muted" style="margin: 0">Loading your W-2s…</p>
      <p v-else-if="w2s.length === 0" style="margin: 0">
        There are no W-2s to download here right now.
      </p>

      <div v-for="{ year, w2, texts } in rows" :key="year" class="w2-row">
        <div class="w2-row-text">
          <strong>{{ w2 ? w2Label(w2) : `${year} W-2` }}</strong>
          <template v-if="w2">
            <span v-if="w2.downloadable || !texts.length" class="muted small block">
              Available here through {{ longDate(w2.accessThrough) }}.
            </span>
            <!-- PAY-317: next to a paper W-2 nothing says which one is right. -->
            <span v-if="w2.corrected && w2.downloadable && !texts.length" class="muted small block">
              This replaces any earlier {{ year }} W-2 you may have. Use this one for your tax
              return.
            </span>
            <template v-if="w2.downloadable">
              <span v-for="line in myW2HelpLines(w2)" :key="line" class="muted small block">
                {{ line }}
              </span>
            </template>
          </template>
          <div v-if="texts.length" :id="`w2-paper-${year}`">
            <p v-for="text in texts" :key="text" class="paper-text">{{ text }}</p>
          </div>
        </div>
        <!-- A real link styled as a button: keyboard-reachable, opens in a new tab. -->
        <a
          v-if="w2?.downloadable"
          :href="myW2Api.pdfUrl(year)"
          target="_blank"
          rel="noopener"
          class="p-button p-component p-button-text p-button-sm download-link"
          :aria-label="`Download ${w2Label(w2)} PDF`"
          :aria-describedby="texts.length ? `w2-paper-${year}` : undefined"
        >
          <i class="pi pi-download" aria-hidden="true" />
          <span>Download PDF</span>
        </a>
        <template v-else-if="w2 && !texts.length">
          <Message v-if="!w2.ready" severity="info" :closable="false" role="status">
            {{ myW2NotReadyText(year) }}
          </Message>
          <span v-else class="small">
            Your {{ year }} W-2 is being updated and can't be downloaded right now. Check back
            later, or contact {{ company }} if you need it sooner.
          </span>
        </template>
      </div>

      <p v-if="contact" class="small footer">
        Questions or need a paper copy? Contact {{ contact.name }},
        <a :href="`tel:${contact.phone}`">{{ contact.phone }}</a>,
        <a :href="`mailto:${contact.email}`">{{ contact.email }}</a>
        <template v-if="contact.mailingAddress">, {{ addressLine(contact.mailingAddress) }}</template>.
      </p>
      <p v-else class="small footer">Questions? Contact {{ company }}.</p>
    </div>
  </div>
</template>

<style scoped>
.block {
  display: block;
}
.w2-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  justify-content: space-between;
  align-items: flex-start;
}
.w2-row-text {
  flex: 1 1 16rem;
  min-width: 0;
  overflow-wrap: anywhere;
}
.paper-text {
  margin: 0.25rem 0 0;
}
.download-link {
  gap: 0.5rem;
  text-decoration: none;
}
.footer {
  margin: 0;
  overflow-wrap: anywhere;
}
</style>
