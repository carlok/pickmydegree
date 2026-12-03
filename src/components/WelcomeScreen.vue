<script setup>
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useGameEngine } from '../composables/useGameEngine';
import { useSound } from '../composables/useSound';

const { t } = useI18n();
const { state, goToRules, goToDonate, resetGame, resumablePhase, resumeGame, exportGame, importGame } = useGameEngine();
const { playSuccess, playTap } = useSound();

// A game left via "Home" is still saved; offer to throw it away only when there is one.
const hasSavedGame = computed(() => state.value.survivingDegrees.length > 0);

const canResume = computed(() => resumablePhase() !== null);

const fileInput = ref(null);
const errorKey = ref(null);
// A saved game is a few KB; anything much bigger is not one.
const MAX_FILE_BYTES = 200 * 1024;

const handleResume = () => {
  playSuccess();
  resumeGame();
};

const handleExport = () => {
  const data = exportGame();
  if (!data) return;
  playTap();
  const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `pick-my-degree-${data.exportedAt.slice(0, 10)}.json`;
  a.click();
  // Some browsers start the download asynchronously; revoking right away can cancel it.
  setTimeout(() => URL.revokeObjectURL(url), 10000);
};

const chooseFile = () => {
  playTap();
  fileInput.value?.click();
};

const handleImport = async (event) => {
  const input = event.target;
  const file = input.files?.[0];
  input.value = ''; // so choosing the same file again fires "change"
  if (!file) return;
  errorKey.value = null;
  let data = null;
  try {
    if (file.size <= MAX_FILE_BYTES) data = JSON.parse(await file.text());
  } catch {
    // Not JSON: reported below
  }
  if (data && canResume.value && !window.confirm(t('common.confirm_replace'))) return;
  const result = importGame(data);
  if (!result.success) errorKey.value = result.messageKey;
};

const handleReset = () => {
  playTap();
  if (window.confirm(t('common.confirm_leave'))) resetGame();
};

const dataSourceHtml = () =>
  t('welcome.data_source', {
    politoLink: '<a href="https://polito.it" target="_blank" rel="noopener noreferrer" class="link-primary">Politecnico di Torino</a>',
    unitoLink: '<a href="https://unito.it" target="_blank" rel="noopener noreferrer" class="link-primary">Università di Torino</a>',
  });
</script>

<template>
  <div class="text-center py-5">
    <div class="mb-5 display-1" aria-hidden="true">🎓</div>
    <h1 class="display-4 fw-bold mb-3">{{ $t('welcome.title') }}</h1>
    <p class="lead text-secondary-emphasis mb-4">{{ $t('welcome.subtitle') }}</p>
    <p class="small text-secondary mb-2 mx-auto" style="max-width: 480px;" v-html="dataSourceHtml()"></p>
    <p class="small text-secondary mb-5 mx-auto" style="max-width: 480px;">{{ $t('welcome.data_academic_year') }}</p>

    <p v-if="canResume" class="mb-3">
      <button type="button" class="btn btn-primary rounded-pill px-4 py-3 fw-bold resume-btn" @click="handleResume">
        {{ $t('welcome.resume') }}
      </button>
    </p>
    <button
      @click="playSuccess(); goToRules()"
      class="btn rounded-pill px-4 py-3 fw-bold d-inline-flex align-items-center justify-content-center gap-2 start-btn"
      :class="canResume ? 'btn-outline-light' : 'btn-primary'"
    >
      {{ $t('welcome.start') }} <span aria-hidden="true">🚀</span>
    </button>

    <div class="mt-4 mx-auto" style="max-width: 480px;">
      <div class="d-flex flex-wrap justify-content-center gap-2">
        <button v-if="canResume" type="button" class="btn btn-outline-light btn-sm rounded-pill px-3 file-btn export-btn" @click="handleExport">
          {{ $t('welcome.export') }}
        </button>
        <button type="button" class="btn btn-outline-light btn-sm rounded-pill px-3 file-btn import-btn" @click="chooseFile">
          {{ $t('welcome.import') }}
        </button>
        <input ref="fileInput" type="file" accept="application/json,.json" class="d-none" @change="handleImport" />
      </div>
      <p class="small text-secondary mt-2 mb-0">{{ $t('welcome.save_note') }}</p>
      <p v-if="errorKey" class="small text-danger mt-2 mb-0" role="alert">{{ $t(errorKey) }}</p>
    </div>

    <p v-if="hasSavedGame" class="mt-4 mb-0">
      <button type="button" class="btn btn-link link-secondary small text-decoration-none back-link" @click="handleReset">
        {{ $t('dev.reset_saved') }}
      </button>
    </p>
    <p class="mt-3 mb-0">
      <button
        type="button"
        class="btn btn-primary rounded-pill px-4 py-3 fw-bold d-inline-flex align-items-center justify-content-center gap-2"
        @click="playTap(); goToDonate()"
      >
        <span aria-hidden="true">🙏</span>
        {{ $t('donate.title') }}
      </button>
    </p>
  </div>
</template>

<style scoped>
.file-btn {
  min-height: 2.75rem;
}
</style>
