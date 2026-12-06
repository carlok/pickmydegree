/**
 * Resuming a game left via Home or Donate, and saving/loading it as a file.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { nextTick } from 'vue';
import { mount, flushPromises } from '@vue/test-utils';
import { createI18n } from 'vue-i18n';
import WelcomeScreen from '../../src/components/WelcomeScreen.vue';
import { useGameEngine } from '../../src/composables/useGameEngine';
import en from '../../src/i18n/en.json';

const i18n = createI18n({ legacy: false, locale: 'en', messages: { en } });
const engine = useGameEngine();
const state = () => engine.state.value;
const ids = (list) => list.map((d) => d.id);
const plain = (value) => JSON.parse(JSON.stringify(value));

/** Start a game and keep `n` degrees, then finish Phase 1. */
function playTo(n) {
  engine.startNewGame();
  engine.completeCategories();
  while (state().survivingDegrees.length > n) engine.togglePhase1Selection(state().survivingDegrees.at(-1).id);
  engine.completePhase1();
}

function finishGame() {
  playTo(4);
  while (state().phase === 'phase3-bracket') engine.resolveBracketMatch(state().currentMatch.a.id);
}

beforeEach(() => {
  engine.resetGame();
});

describe('resume', () => {
  it('has nothing to resume without a game', () => {
    expect(engine.resumablePhase()).toBeNull();
    expect(engine.resumeGame()).toBe(false);
    engine.goToDonate();
    engine.goToWelcome();
    expect(engine.resumablePhase()).toBeNull();
  });

  it.each([
    ['categories', () => engine.startNewGame()],
    ['phase1', () => { engine.startNewGame(); engine.completeCategories(); }],
    ['phase2', () => playTo(6)],
    ['phase3-bracket', () => playTo(4)],
  ])('returns to %s after leaving via Home, with the same cards', (phase, reach) => {
    reach();
    const before = ids(state().survivingDegrees);
    const match = state().currentMatch && ids([state().currentMatch.a, state().currentMatch.b]);
    engine.goToWelcome();
    expect(state().phase).toBe('welcome');
    expect(engine.resumeGame()).toBe(true);
    expect(state().phase).toBe(phase);
    expect(ids(state().survivingDegrees)).toEqual(before);
    if (match) expect(ids([state().currentMatch.a, state().currentMatch.b])).toEqual(match);
  });

  it('gets the result back after visiting Donate from Results', () => {
    finishGame();
    const winner = state().winner.id;
    engine.goToDonate();
    engine.goToWelcome();
    expect(engine.resumablePhase()).toBe('results');
    engine.resumeGame();
    expect(state().phase).toBe('results');
    expect(state().winner.id).toBe(winner);
  });

  it('survives a detour through Rules and a page reload', async () => {
    playTo(6);
    engine.goToWelcome();
    engine.goToRules();
    engine.goToWelcome();
    await nextTick();
    engine.init();
    expect(engine.resumablePhase()).toBe('phase2');
  });

  it.each([
    ['phase2', () => playTo(6)],
    ['phase3-bracket', () => playTo(4)],
    ['results', finishGame],
  ])('works out the screen for a game stranded by the old code (%s)', async (phase, reach) => {
    reach();
    engine.goToWelcome();
    await nextTick();
    const saved = JSON.parse(localStorage.getItem('pick-my-degree-v1'));
    delete saved.resumePhase;
    localStorage.setItem('pick-my-degree-v1', JSON.stringify(saved));
    engine.init();
    expect(engine.resumablePhase()).toBe(phase);
    expect(engine.resumeGame()).toBe(true);
    expect(state().phase).toBe(phase);
  });

  it('a new game forgets where the old one was left', () => {
    playTo(4);
    engine.goToWelcome();
    engine.startNewGame();
    expect(state().resumePhase).toBeNull();
    expect(engine.resumablePhase()).toBe('categories');
  });
});

describe('saved-game file', () => {
  const file = () => plain(engine.exportGame());

  it('exports ids only, and nothing when there is no game', () => {
    expect(engine.exportGame()).toBeNull();
    playTo(6);
    const data = file();
    expect(data.app).toBe('pick-my-degree');
    expect(data.game.v).toBe(2);
    expect(typeof data.game.survivingDegrees[0]).toBe('string');
    expect(JSON.stringify(data).length).toBeLessThan(20 * 1024);
  });

  it('a file saved while still on a game screen records that screen', () => {
    engine.startNewGame();
    engine.completeCategories(); // Phase 1, nothing removed yet
    expect(file().game.resumePhase).toBe('phase1');
  });

  it('a file written mid-game restores that game on a clean browser', () => {
    playTo(6);
    engine.resolvePhase2Match(state().currentMatch.a.id);
    const expected = plain(state());
    const data = file();
    engine.resetGame();
    expect(engine.importGame(data)).toEqual({ success: true });
    expect(plain(state())).toEqual(expected);
  });

  it('restores a finished game to its result', () => {
    finishGame();
    const winner = state().winner.id;
    engine.goToWelcome();
    const data = file();
    engine.resetGame();
    engine.importGame(data);
    expect(state().phase).toBe('results');
    expect(state().winner.id).toBe(winner);
  });

  it.each([
    ['nothing', () => null],
    ['another app', (d) => ({ ...d, app: 'something-else' })],
    ['no game', (d) => ({ app: d.app })],
    ['a newer version', (d) => ({ ...d, game: { ...d.game, v: 99 } })],
    ['only unknown ids', (d) => ({ ...d, game: { ...d.game, survivingDegrees: ['x'], winner: null } })],
    ['a bracket that cannot be played', (d) => ({ ...d, game: { ...d.game, resumePhase: 'phase3-bracket', currentMatch: null, bracketQueue: [], nextRoundQueue: [], bracketTotal: 0 } })],
  ])('rejects a file with %s and keeps the current game', (_label, spoil) => {
    playTo(6);
    const data = spoil(file());
    const current = plain(state());
    expect(engine.importGame(data)).toEqual({ success: false, messageKey: 'errors.import_failed' });
    expect(plain(state())).toEqual(current);
  });

  it('clamps absurd numbers and drops duplicate ids, so a bad file cannot freeze the page', () => {
    playTo(4);
    const data = file();
    data.game.bracketTotal = 1e9;
    data.game.round = -5;
    data.game.phase2TotalPairs = 1e9;
    data.game.survivingDegrees = [...data.game.survivingDegrees, ...data.game.survivingDegrees];
    engine.resetGame();
    expect(engine.importGame(data).success).toBe(true);
    expect(state().bracketTotal).toBe(0);
    expect(state().round).toBe(1);
    expect(state().phase2TotalPairs).toBe(0);
    expect(new Set(ids(state().survivingDegrees)).size).toBe(state().survivingDegrees.length);
  });
});

describe('welcome screen controls', () => {
  const mountWelcome = () => mount(WelcomeScreen, { global: { plugins: [i18n] } });

  async function pick(wrapper, content, size) {
    const input = wrapper.find('input[type="file"]');
    const chosen = { size: size ?? content.length, text: () => Promise.resolve(content) };
    Object.defineProperty(input.element, 'files', { value: [chosen], configurable: true });
    await input.trigger('change');
    await flushPromises();
  }

  it('shows only Load when there is no game', () => {
    const wrapper = mountWelcome();
    expect(wrapper.find('.resume-btn').exists()).toBe(false);
    expect(wrapper.find('.export-btn').exists()).toBe(false);
    expect(wrapper.find('.import-btn').exists()).toBe(true);
    expect(wrapper.find('.start-btn').classes()).toContain('btn-primary');
  });

  it('Resume takes you back to the game', async () => {
    playTo(6);
    engine.goToWelcome();
    const wrapper = mountWelcome();
    expect(wrapper.find('.start-btn').classes()).toContain('btn-outline-light');
    await wrapper.find('.resume-btn').trigger('click');
    expect(state().phase).toBe('phase2');
  });

  it('Save downloads a JSON file named by date', async () => {
    playTo(6);
    engine.goToWelcome();
    const createURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
      expect(this.download).toMatch(/^pick-my-degree-\d{4}-\d{2}-\d{2}\.json$/);
    });
    await mountWelcome().find('.export-btn').trigger('click');
    expect(click).toHaveBeenCalledOnce();
    createURL.mockRestore();
    click.mockRestore();
  });

  it('Load restores a game from a chosen file', async () => {
    playTo(6);
    const content = JSON.stringify(engine.exportGame());
    engine.resetGame();
    await pick(mountWelcome(), content);
    expect(state().phase).toBe('phase2');
  });

  it('Load asks before replacing a game, and keeps it when declined', async () => {
    playTo(6);
    const content = JSON.stringify(engine.exportGame());
    engine.startNewGame();
    engine.goToWelcome();
    window.confirm = vi.fn(() => false);
    await pick(mountWelcome(), content);
    expect(window.confirm).toHaveBeenCalled();
    expect(state().phase).toBe('welcome');
    expect(engine.resumablePhase()).toBe('categories');
  });

  it.each([
    ['not JSON', 'hello', undefined],
    ['too large', '{}', 10 * 1024 * 1024],
  ])('Load reports a file that is %s', async (_label, content, size) => {
    const wrapper = mountWelcome();
    await pick(wrapper, content, size);
    expect(wrapper.find('[role="alert"]').text()).toContain('does not contain a game');
    expect(state().phase).toBe('welcome');
  });
});
