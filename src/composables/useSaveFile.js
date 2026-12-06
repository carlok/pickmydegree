import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useGameEngine } from './useGameEngine';

// A saved game is a few KB; anything much bigger is not one.
const MAX_FILE_BYTES = 200 * 1024;

/** Saving the game to a JSON file and loading it back. Shared by the Welcome screen and the menu. */
export function useSaveFile() {
  const { t } = useI18n();
  const { resumablePhase, exportGame, importGame } = useGameEngine();

  const canSave = computed(() => resumablePhase() !== null);

  /** Downloads the current game. Returns false when there is no game to save. */
  const saveToFile = () => {
    const data = exportGame();
    if (!data) return false;
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `pick-my-degree-${data.exportedAt.slice(0, 10)}.json`;
    a.click();
    // Some browsers start the download asynchronously; revoking right away can cancel it.
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return true;
  };

  /**
   * Loads a game from a chosen file, asking before it replaces a game in progress.
   * Returns { success }, { success: false, messageKey } on a bad file, or { cancelled: true }.
   */
  const loadFromFile = async (file) => {
    let data = null;
    try {
      if (file.size <= MAX_FILE_BYTES) data = JSON.parse(await file.text());
    } catch {
      // Not JSON: importGame reports it
    }
    if (data && canSave.value && !window.confirm(t('common.confirm_replace'))) return { success: false, cancelled: true };
    return importGame(data);
  };

  return { canSave, saveToFile, loadFromFile };
}
