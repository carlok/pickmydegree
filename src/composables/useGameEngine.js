import { ref, watch } from 'vue';
import { useDataStore } from './useDataStore';
import { allDegrees } from '../data';

// Valid phases so we can detect corrupted/old saved state
const VALID_PHASES = ['welcome', 'rules', 'donate', 'categories', 'phase1', 'phase2', 'phase3-bracket', 'results'];
// Phases in which a game is in progress: they need at least one surviving degree to make sense.
const GAME_PHASES = ['categories', 'phase1', 'phase2', 'phase3-bracket'];
// Screens a game can be left on and resumed to.
const RESUMABLE_PHASES = [...GAME_PHASES, 'results'];

/** Marks a saved-game file as ours. */
const FILE_APP_ID = 'pick-my-degree';

/** Bump when the saved shape changes incompatibly. Saves without `v` are the legacy full-object format. */
const STATE_VERSION = 2;

const degreeById = new Map(allDegrees.map((d) => [d.id, d]));

const defaultState = () => ({
    phase: 'welcome',
    survivingDegrees: [],
    eliminatedDegrees: [],
    phase2Queue: [],
    phase2TotalPairs: 0,
    bracketQueue: [],
    nextRoundQueue: [],
    currentMatch: null,
    round: 1,
    winner: null,
    bracketTotal: 0,
    resumePhase: null
});

// Singleton: shared state and store so all components see the same game state
const store = useDataStore();
const state = ref(defaultState());

/** Compact, id-based snapshot: degree text never goes to storage, so edits to degrees.json apply on reload. */
function serialize(s) {
    const matchRef = (m) => (m && m.a && m.b ? { a: m.a.id, b: m.b.id } : null);
    return {
        v: STATE_VERSION,
        phase: s.phase,
        survivingDegrees: s.survivingDegrees.map((d) => d.id),
        eliminatedDegrees: s.eliminatedDegrees.map(({ id, round, eliminatedAtIndex }) =>
            eliminatedAtIndex == null ? { id, round } : { id, round, eliminatedAtIndex }
        ),
        phase2Queue: s.phase2Queue.map(matchRef).filter(Boolean),
        phase2TotalPairs: s.phase2TotalPairs,
        bracketQueue: s.bracketQueue.map(matchRef).filter(Boolean),
        nextRoundQueue: s.nextRoundQueue.map((d) => d.id),
        currentMatch: matchRef(s.currentMatch),
        round: s.round,
        winner: s.winner ? s.winner.id : null,
        bracketTotal: s.bracketTotal,
        resumePhase: s.resumePhase
    };
}

watch(state, (newState) => {
    if (newState.phase === 'welcome' && newState.survivingDegrees.length === 0) {
        store.clear();
    } else {
        store.save(serialize(newState));
    }
}, { deep: true });

// A saved entry is either an id string or an object with an `id` (legacy format); both resolve against the current data.
function hydrateDegree(entry) {
    const id = typeof entry === 'string' ? entry : entry?.id;
    return degreeById.get(id) ?? null;
}

function hydrateEliminated(entry) {
    const base = hydrateDegree(entry);
    if (!base || typeof entry !== 'object' || typeof entry.round !== 'string') return null;
    const degree = { ...base, round: entry.round };
    if (Number.isInteger(entry.eliminatedAtIndex) && entry.eliminatedAtIndex >= 0) degree.eliminatedAtIndex = entry.eliminatedAtIndex;
    return degree;
}

function hydrateMatch(entry) {
    const a = hydrateDegree(entry?.a);
    const b = hydrateDegree(entry?.b);
    return a && b ? { a, b } : null;
}

/** Saved numbers drive loops in the UI (bracket dots), so anything out of range falls back. */
function intInRange(value, min, max, fallback) {
    return Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}

const uniqueById = (degrees) => [...new Map(degrees.map((d) => [d.id, d])).values()];

/** The screen a saved game was left on; worked out from its contents for saves that didn't record it. */
function resumePhaseFor(s) {
    if (s.survivingDegrees.length === 0 && !s.winner) return null;
    // Still on a game screen (e.g. saving from the menu mid-game): that is the screen.
    if (RESUMABLE_PHASES.includes(s.phase)) return s.phase;
    if (RESUMABLE_PHASES.includes(s.resumePhase)) return s.resumePhase;
    if (s.winner) return 'results';
    if (s.bracketTotal > 0) return 'phase3-bracket';
    if (s.phase2TotalPairs > 0) return 'phase2';
    if (s.eliminatedDegrees.some((d) => d.round === 'phase1')) return 'phase1';
    return 'categories';
}

/** Returns a rebuilt state object or null if saved is invalid (so we don't apply it after refresh). */
function validateSavedState(saved) {
    if (!saved || typeof saved !== 'object') return null;
    if (saved.v != null && saved.v !== STATE_VERSION) return null;
    const phase = saved.phase;
    if (!VALID_PHASES.includes(phase)) return null;
    if (!Array.isArray(saved.survivingDegrees)) return null;
    if (!Array.isArray(saved.eliminatedDegrees)) return null;
    const list = (arr) => (Array.isArray(arr) ? uniqueById(arr.map(hydrateDegree).filter(Boolean)) : []);
    const matches = (arr) => (Array.isArray(arr) ? arr.map(hydrateMatch).filter(Boolean) : []);
    const restored = {
        phase,
        survivingDegrees: list(saved.survivingDegrees),
        eliminatedDegrees: uniqueById(saved.eliminatedDegrees.map(hydrateEliminated).filter(Boolean)),
        phase2Queue: matches(saved.phase2Queue),
        phase2TotalPairs: intInRange(saved.phase2TotalPairs, 0, allDegrees.length, 0),
        bracketQueue: matches(saved.bracketQueue),
        nextRoundQueue: list(saved.nextRoundQueue),
        currentMatch: hydrateMatch(saved.currentMatch),
        round: intInRange(saved.round, 1, 16, 1),
        winner: hydrateDegree(saved.winner),
        bracketTotal: intInRange(saved.bracketTotal, 2, allDegrees.length, 0),
        resumePhase: RESUMABLE_PHASES.includes(saved.resumePhase) ? saved.resumePhase : null
    };
    if (GAME_PHASES.includes(phase) && restored.survivingDegrees.length === 0) return null;
    if (phase === 'results' && !restored.winner) return null;
    return restored;
}

// Utility: Fisher-Yates shuffle
function shuffle(array) {
    let currentIndex = array.length, randomIndex;
    while (currentIndex != 0) {
        randomIndex = Math.floor(Math.random() * currentIndex);
        currentIndex--;
        [array[currentIndex], array[randomIndex]] = [array[randomIndex], array[currentIndex]];
    }
    return array;
}

export function useGameEngine() {
    // --- Initialization & Persistence ---

    /** Repairs bracket state when we have phase3-bracket but no current match (e.g. after reload). */
    const repairBracketState = () => {
        const s = state.value;
        if (s.phase !== 'phase3-bracket' || s.currentMatch != null || (s.bracketQueue && s.bracketQueue.length > 0)) return;
        const total = s.bracketTotal || 0;
        if (total < 2) return;
        const next = s.nextRoundQueue || [];
        if (next.length > 0) {
            // Between rounds: build queue from nextRoundQueue
            state.value.bracketQueue = [];
            for (let i = 0; i < next.length; i += 2) {
                if (next[i + 1] != null) state.value.bracketQueue.push({ a: next[i], b: next[i + 1] });
            }
        } else {
            // Start of bracket (round 1): build queue from survivingDegrees
            const survivors = s.survivingDegrees || [];
            if (survivors.length < 2) return;
            state.value.bracketQueue = [];
            for (let i = 0; i < survivors.length; i += 2) {
                if (survivors[i + 1] != null) state.value.bracketQueue.push({ a: survivors[i], b: survivors[i + 1] });
            }
        }
        if (state.value.bracketQueue.length > 0) {
            state.value.currentMatch = state.value.bracketQueue.shift();
        }
    };

    /** Phase 2 saved without a current match: take the next queued pair, or move on when the queue is spent. */
    const repairPhase2State = () => {
        const s = state.value;
        if (s.phase !== 'phase2' || s.currentMatch != null) return;
        if (s.phase2Queue.length === 0 && s.nextRoundQueue.length === 0) return;
        nextPhase2Match();
    };

    /** After loading a game screen: rebuild a missing match. False when there is still nothing to play. */
    const settle = () => {
        if (state.value.phase === 'phase2') repairPhase2State();
        if (state.value.phase === 'phase3-bracket') repairBracketState();
        const s = state.value;
        if ((s.phase === 'phase2' || s.phase === 'phase3-bracket') && !s.currentMatch) return false;
        return s.phase !== 'results' || !!s.winner;
    };

    const init = () => {
        try {
            const saved = store.load();
            const validated = validateSavedState(saved);
            if (validated) {
                state.value = validated;
                // Unusable save: start clean rather than show a frozen screen.
                if (!settle()) state.value = defaultState();
            }
        } catch (_) {
            // If load or validate throws (e.g. corrupted data), keep default state so the app doesn't go blank
        }
    };

    const resetGame = () => {
        store.clear();
        state.value = defaultState();
    };

    /** Switch to a screen outside the game, remembering the game screen being left. */
    const leaveFor = (phase) => {
        if (RESUMABLE_PHASES.includes(state.value.phase)) state.value.resumePhase = state.value.phase;
        state.value.phase = phase;
    };

    const goToRules = () => leaveFor('rules');
    const goToWelcome = () => leaveFor('welcome');
    const goToDonate = () => leaveFor('donate');

    /** The screen "Resume" would return to, or null when there is no game to return to. */
    const resumablePhase = () => resumePhaseFor(state.value);

    const resumeGame = () => {
        const target = resumablePhase();
        if (!target) return false;
        const before = { ...state.value };
        state.value.phase = target;
        state.value.resumePhase = null;
        if (!settle()) {
            state.value = before;
            return false;
        }
        return true;
    };

    // --- Saved-game file ---

    /** Plain object to write to a file, or null when there is no game. Holds ids only, like the browser save. */
    const exportGame = () => {
        const target = resumablePhase();
        if (!target) return null;
        return {
            app: FILE_APP_ID,
            exportedAt: new Date().toISOString(),
            game: { ...serialize(state.value), phase: 'welcome', resumePhase: target }
        };
    };

    /** Replace the current game with one from a file and go to where it was left. A bad file changes nothing. */
    const importGame = (data) => {
        const failed = { success: false, messageKey: 'errors.import_failed' };
        if (!data || data.app !== FILE_APP_ID || data.game?.v !== STATE_VERSION) return failed;
        const restored = validateSavedState(data.game);
        if (!restored || !resumePhaseFor(restored)) return failed;
        const before = state.value;
        state.value = restored;
        if (!resumeGame()) {
            state.value = before;
            return failed;
        }
        return { success: true };
    };

    const startNewGame = () => {
        state.value = {
            ...defaultState(),
            phase: 'categories',
            survivingDegrees: shuffle([...allDegrees])
        };
    };

    /** Remove a whole category: all degrees in that category are eliminated (Phase 0: by category). */
    const removeCategory = (categoryName) => {
        if (state.value.phase !== 'categories') return;
        const surviving = state.value.survivingDegrees;
        const toRemove = surviving.filter((d) => d.category === categoryName);
        if (toRemove.length === 0) return;
        state.value.survivingDegrees = surviving.filter((d) => d.category !== categoryName);
        state.value.eliminatedDegrees = [
            ...state.value.eliminatedDegrees,
            ...toRemove.map((d) => ({ ...d, round: 'categories' }))
        ];
    };

    /** Leave categories phase and go to Phase 1 (filter). Requires at least 2 survivors. */
    const completeCategories = () => {
        if (state.value.phase !== 'categories') return { success: false };
        if (state.value.survivingDegrees.length < 2) return { success: false, messageKey: 'errors.keep_at_least_two' };
        state.value.phase = 'phase1';
        return { success: true };
    };

    /** Restore a removed category (Phase 0): move all its degrees from eliminated back to surviving. */
    const restoreCategory = (categoryName) => {
        if (state.value.phase !== 'categories') return { success: false };
        const eliminated = state.value.eliminatedDegrees;
        const toRestore = eliminated.filter((d) => d.round === 'categories' && d.category === categoryName);
        if (toRestore.length === 0) return { success: false };
        const cleanDegrees = toRestore.map((item) => {
            const { round: __, ...deg } = item;
            return deg;
        });
        state.value.eliminatedDegrees = eliminated.filter((d) => !(d.round === 'categories' && d.category === categoryName));
        state.value.survivingDegrees = [...state.value.survivingDegrees, ...cleanDegrees];
        return { success: true };
    };

    // --- Phase 1: Hard Filtering ---

    const togglePhase1Selection = (id) => {
        const surviving = state.value.survivingDegrees;
        const surIndex = surviving.findIndex(d => d.id === id);
        if (surIndex > -1) {
            const [removed] = surviving.splice(surIndex, 1);
            state.value.survivingDegrees = surviving;
            state.value.eliminatedDegrees = [...state.value.eliminatedDegrees, { ...removed, round: 'phase1', eliminatedAtIndex: surIndex }];
        } else {
            const eliminated = state.value.eliminatedDegrees;
            const elimIndex = eliminated.findIndex(d => d.id === id);
            if (elimIndex > -1) {
                const item = eliminated[elimIndex];
                const at = item.eliminatedAtIndex != null ? Math.min(item.eliminatedAtIndex, surviving.length) : surviving.length;
                const { eliminatedAtIndex: _, round: __, ...degree } = item;
                const newEliminated = eliminated.slice(0, elimIndex).concat(eliminated.slice(elimIndex + 1));
                const newSurviving = surviving.slice(0, at).concat(degree, surviving.slice(at));
                state.value.eliminatedDegrees = newEliminated;
                state.value.survivingDegrees = newSurviving;
            }
        }
    };

    /** Restore the most recently Phase 1 eliminated degree at its original position (category removals are not undone here). */
    const undoPhase1 = () => {
        if (state.value.phase !== 'phase1') return { success: false };
        const eliminated = state.value.eliminatedDegrees;
        let idx = -1;
        for (let i = eliminated.length - 1; i >= 0; i--) {
            if (eliminated[i].round === 'phase1') { idx = i; break; }
        }
        if (idx === -1) return { success: false };
        const item = eliminated[idx];
        const at = item.eliminatedAtIndex != null ? Math.min(item.eliminatedAtIndex, state.value.survivingDegrees.length) : state.value.survivingDegrees.length;
        const { eliminatedAtIndex: _, round: __, ...degree } = item;
        state.value.eliminatedDegrees = eliminated.slice(0, idx).concat(eliminated.slice(idx + 1));
        state.value.survivingDegrees = state.value.survivingDegrees.slice(0, at).concat(degree, state.value.survivingDegrees.slice(at));
        return { success: true };
    };

    const completePhase1 = () => {
        if (state.value.phase !== 'phase1') return { success: false };
        if (state.value.survivingDegrees.length < 2) {
            return { success: false, messageKey: 'errors.keep_at_least_two' };
        }

        // Check if power of 2
        const n = state.value.survivingDegrees.length;
        const isPowerOf2 = (n & (n - 1)) === 0;

        // If not a power of 2 after Phase 1, we reduce to the largest power of 2 via Phase 2
        // (minimal number of pairwise "keep one, discard one" matches; rest get a bye). Then bracket.
        // If already a power of 2 (any size) -> go to Bracket directly.
        if (isPowerOf2) {
            startBracketPhase();
        } else {
            startPhase2();
        }
        return { success: true };
    };

    // --- Phase 2: Direct elimination to reach a power of 2 ---
    // After Phase 1 we may have e.g. 20 or 12 survivors. We run pairwise "keep one, discard one"
    // until we have exactly the largest power of 2 ≤ current count (e.g. 20→16, 12→8). Byes are used
    // so we need exactly (current - target) eliminations, i.e. that many matches.

    const startPhase2 = () => {
        state.value.phase = 'phase2';
        state.value.round = 1;

        const currentCount = state.value.survivingDegrees.length;
        const target = Math.pow(2, Math.floor(Math.log2(currentCount))); // largest power of 2 ≤ current
        const numEliminationsNeeded = currentCount - target;
        // numEliminationsNeeded matches (each eliminates 1); 2*numEliminationsNeeded players in matches; rest get a bye.

        // Shuffle to ensure random matchups
        state.value.survivingDegrees = shuffle(state.value.survivingDegrees);

        const players = state.value.survivingDegrees.slice(0, numEliminationsNeeded * 2);
        const byePlayers = state.value.survivingDegrees.slice(numEliminationsNeeded * 2);

        // Queue matches
        state.value.phase2Queue = [];
        for (let i = 0; i < players.length; i += 2) {
            state.value.phase2Queue.push({
                a: players[i],
                b: players[i + 1]
            });
        }
        state.value.phase2TotalPairs = state.value.phase2Queue.length;

        // Bye players go straight to the next-round holding area; match winners are added as pairs resolve.
        state.value.nextRoundQueue = [...byePlayers];

        nextPhase2Match();
    };

    const nextPhase2Match = () => {
        if (state.value.phase2Queue.length === 0) {
            // Phase 2 Done.
            // Move winners (nextRoundQueue) back to survivingDegrees
            state.value.survivingDegrees = [...state.value.nextRoundQueue];
            state.value.nextRoundQueue = [];

            // Proceed to Bracket
            startBracketPhase();
            return;
        }
        state.value.currentMatch = state.value.phase2Queue.shift();
    };

    /** keepId = the degree to KEEP (winner); the other is discarded. Ignored when there is no live match or the id isn't in it. */
    const resolvePhase2Match = (keepId) => {
        if (state.value.phase !== 'phase2') return false;
        const match = state.value.currentMatch;
        if (!match || (match.a.id !== keepId && match.b.id !== keepId)) return false;
        const { a, b } = match;
        const winner = a.id === keepId ? a : b;
        const loser = a.id === keepId ? b : a;

        state.value.nextRoundQueue.push(winner);
        state.value.eliminatedDegrees.push({ ...loser, round: 'phase2' });

        state.value.currentMatch = null;
        nextPhase2Match();
        return true;
    };

    const resolvePhase2MatchRandomly = () => {
        if (state.value.phase !== 'phase2' || !state.value.currentMatch) return null;
        const { a, b } = state.value.currentMatch;
        const keep = Math.random() < 0.5 ? a : b;
        resolvePhase2Match(keep.id);
        return keep;
    };

    // --- Phase 3: Bracket ---

    const startBracketPhase = () => {
        state.value.phase = 'phase3-bracket';
        state.value.round = 1;
        const survLen = state.value.survivingDegrees.length;
        state.value.bracketTotal = survLen;

        state.value.survivingDegrees = shuffle(state.value.survivingDegrees);

        state.value.bracketQueue = [];
        for (let i = 0; i < state.value.survivingDegrees.length; i += 2) {
            state.value.bracketQueue.push({
                a: state.value.survivingDegrees[i],
                b: state.value.survivingDegrees[i + 1]
            });
        }
        state.value.nextRoundQueue = [];

        nextBracketMatch();
    };

    const nextBracketMatch = () => {
        if (state.value.bracketQueue.length === 0) {
            // Round Complete
            // If only 1 winner -> Results
            if (state.value.nextRoundQueue.length === 1) {
                state.value.winner = state.value.nextRoundQueue[0];
                state.value.phase = 'results';
                return;
            }

            // Setup next round
            state.value.round++;
            const survivors = [...state.value.nextRoundQueue];
            state.value.nextRoundQueue = [];

            // Create new matches
            state.value.bracketQueue = [];
            for (let i = 0; i < survivors.length; i += 2) {
                state.value.bracketQueue.push({
                    a: survivors[i],
                    b: survivors[i + 1]
                });
            }
        }

        state.value.currentMatch = state.value.bracketQueue.shift();
    };

    /** Ignored when there is no live match or the id isn't in it (e.g. a second tap on a card that already resolved). */
    const resolveBracketMatch = (winnerId) => {
        if (state.value.phase !== 'phase3-bracket') return false;
        const match = state.value.currentMatch;
        if (!match || (match.a.id !== winnerId && match.b.id !== winnerId)) return false;
        const { a, b } = match;
        const winner = a.id === winnerId ? a : b;
        const loser = a.id === winnerId ? b : a;

        state.value.nextRoundQueue.push(winner);
        state.value.eliminatedDegrees.push({ ...loser, round: `bracket-${state.value.round}` });

        state.value.currentMatch = null;
        nextBracketMatch();
        return true;
    };

    return {
        state,
        init,
        resetGame,
        goToRules,
        goToWelcome,
        goToDonate,
        resumablePhase,
        resumeGame,
        exportGame,
        importGame,
        startNewGame,
        removeCategory,
        completeCategories,
        restoreCategory,
        togglePhase1Selection,
        undoPhase1,
        completePhase1,
        resolvePhase2Match,
        resolvePhase2MatchRandomly,
        resolveBracketMatch,
        repairBracketState
    };
}
