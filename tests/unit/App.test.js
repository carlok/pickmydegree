/**
 * Unit tests for App: header, phase routing, menu, donate/home from menu.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createI18n } from 'vue-i18n';
import App from '../../src/App.vue';
import { useGameEngine } from '../../src/composables/useGameEngine';
import { useDataStore } from '../../src/composables/useDataStore';
import en from '../../src/i18n/en.json';

const mockModalInstance = { show: vi.fn(), hide: vi.fn() };
const mockOffcanvasInstance = { show: vi.fn(), hide: vi.fn() };

vi.mock('../../src/bootstrap-js', () => ({
  Modal: {
    getOrCreateInstance: vi.fn(() => mockModalInstance),
    getInstance: vi.fn(() => mockModalInstance),
  },
  Offcanvas: {
    getOrCreateInstance: vi.fn(() => mockOffcanvasInstance),
    getInstance: vi.fn(() => mockOffcanvasInstance),
  },
}));

const i18n = createI18n({ legacy: false, locale: 'en', messages: { en } });

function mountApp() {
  return mount(App, { global: { plugins: [i18n] } });
}

describe('App', () => {
  beforeEach(() => {
    const engine = useGameEngine();
    engine.resetGame();
  });

  it('renders header with Pick My Degree title', () => {
    const wrapper = mountApp();
    expect(wrapper.text()).toMatch(/Pick My Degree/);
  });

  it('shows welcome content when phase is welcome', () => {
    const wrapper = mountApp();
    expect(useGameEngine().state.value.phase).toBe('welcome');
    expect(wrapper.text()).toMatch(/Pick My Degree|Start|Inizia|Discover/i);
  });

  it('shows rules when phase is rules', async () => {
    const engine = useGameEngine();
    engine.goToRules();
    useDataStore().save({ phase: 'invalid' }); // so init() does not overwrite state
    const wrapper = mountApp();
    await wrapper.vm.$nextTick();
    expect(engine.state.value.phase).toBe('rules');
    expect(wrapper.find('.rule-step').exists()).toBe(true);
  });

  it('shows donate screen when phase is donate', async () => {
    const engine = useGameEngine();
    engine.goToDonate();
    const wrapper = mountApp();
    await wrapper.vm.$nextTick();
    expect(wrapper.text()).toMatch(/Donate|Donazione|support|Satispay/i);
  });

  it('header home link navigates to welcome', async () => {
    const engine = useGameEngine();
    engine.goToRules();
    const wrapper = mountApp();
    await wrapper.vm.$nextTick();
    const homeLink = wrapper.find('header a');
    await homeLink.trigger('click');
    expect(engine.state.value.phase).toBe('welcome');
  });

  it('hamburger menu button exists and opens menu', async () => {
    const wrapper = mountApp();
    const menuBtn = wrapper.find('button[title="Menu"]');
    expect(menuBtn.exists()).toBe(true);
    await menuBtn.trigger('click');
    await wrapper.vm.$nextTick();
    expect(wrapper.find('#menuOffcanvas').exists()).toBe(true);
    expect(wrapper.find('.offcanvas-body').exists()).toBe(true);
  });

  it('menu contains Home, GitHub, donate and thanks card', () => {
    const wrapper = mountApp();
    const body = wrapper.find('.offcanvas-body');
    expect(body.exists()).toBe(true);
    expect(body.text()).toMatch(/Home|Menu/i);
    expect(body.text()).toMatch(/GitHub|repo/i);
    expect(body.text()).toMatch(/Donate|Donazione/i);
    expect(body.find('.thanks-card').exists()).toBe(true);
  });

  it('locale toggle switches between EN and IT', async () => {
    const wrapper = mountApp();
    const buttons = wrapper.findAll('button');
    const localeBtn = buttons.find(b => /IT|EN/.test(b.text()));
    expect(localeBtn).toBeDefined();
    const initialText = localeBtn.text();
    await localeBtn.trigger('click');
    await wrapper.vm.$nextTick();
    const afterButtons = wrapper.findAll('button');
    const afterLocaleBtn = afterButtons.find(b => /IT|EN/.test(b.text()));
    expect(afterLocaleBtn.text()).not.toBe(initialText);
  });

  it('opens the degree description in the modal, loading the text on demand, and flags it open for Phase 2', async () => {
    const engine = useGameEngine();
    engine.startNewGame();
    engine.completeCategories();
    useDataStore().save({ phase: 'invalid' }); // so init() does not overwrite state
    const wrapper = mountApp();
    await wrapper.vm.$nextTick();
    await wrapper.find('.card-info-btn').trigger('click');
    await vi.waitFor(() => expect(wrapper.find('.modal-body').text().length).toBeGreaterThan(40));
    expect(wrapper.find('.modal-body .badge').exists()).toBe(true);
    expect(mockModalInstance.show).toHaveBeenCalled();
    expect(wrapper.find('.modal-title').text()).not.toBe('');

    // Bootstrap announces the close with a native "hidden.bs.modal" event; the modal must reset on it.
    wrapper.find('.modal').element.dispatchEvent(new Event('hidden.bs.modal'));
    await wrapper.vm.$nextTick();
    expect(wrapper.find('.modal-title').text()).toBe('');
    expect(wrapper.find('.modal-body').text()).toBe('');
  });

  it('sets the page language to match the locale', async () => {
    const wrapper = mountApp();
    const localeBtn = wrapper.findAll('button').find(b => /^(IT|EN)$/.test(b.text()));
    await localeBtn.trigger('click');
    await wrapper.vm.$nextTick();
    expect(document.documentElement.lang).toBe(i18n.global.locale.value);
    expect(localStorage.getItem('pick-my-degree-locale')).toBe(i18n.global.locale.value);
  });

  describe('menu save and load', () => {
    async function pick(wrapper, content) {
      const input = wrapper.find('#menuOffcanvas input[type="file"]');
      Object.defineProperty(input.element, 'files', {
        value: [{ size: content.length, text: () => Promise.resolve(content) }],
        configurable: true,
      });
      await input.trigger('change');
      await flushPromises();
    }

    it('always shows both buttons; Save is disabled until there is a game', () => {
      const wrapper = mountApp();
      expect(wrapper.find('.menu-load-btn').attributes('disabled')).toBeUndefined();
      expect(wrapper.find('.menu-save-btn').attributes('disabled')).toBeDefined();
    });

    it('Save downloads the game from any screen, mid-game included', async () => {
      const engine = useGameEngine();
      engine.startNewGame();
      engine.completeCategories();
      useDataStore().save({ phase: 'invalid' }); // so init() does not overwrite state
      const wrapper = mountApp();
      expect(engine.state.value.phase).toBe('phase1');
      const createURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      await wrapper.find('.menu-save-btn').trigger('click');
      expect(click).toHaveBeenCalledOnce();
      const blob = createURL.mock.calls[0][0];
      expect(JSON.parse(await blob.text()).game.resumePhase).toBe('phase1');
      createURL.mockRestore();
      click.mockRestore();
    });

    it('Load restores a game and Save/Load keep working afterwards', async () => {
      const engine = useGameEngine();
      engine.startNewGame();
      engine.completeCategories();
      const content = JSON.stringify(engine.exportGame());
      engine.resetGame();
      const wrapper = mountApp();
      await pick(wrapper, content);
      expect(engine.state.value.phase).toBe('phase1');
      expect(mockOffcanvasInstance.hide).toHaveBeenCalled();
      await wrapper.vm.$nextTick();
      expect(wrapper.find('.menu-save-btn').attributes('disabled')).toBeUndefined();
    });

    it('Load reports a bad file inside the menu and changes nothing', async () => {
      const wrapper = mountApp();
      await pick(wrapper, 'not json');
      expect(wrapper.find('#menuOffcanvas [role="alert"]').text()).toContain('does not contain a game');
      expect(useGameEngine().state.value.phase).toBe('welcome');
    });
  });
});
