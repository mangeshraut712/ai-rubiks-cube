/**
 * Zustand store for global cube state management
 * Modern state management for 2026
 */
import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { immer } from "zustand/middleware/immer";
import { THEME_STORAGE_KEY } from "../utils/theme";
import { createSolvedCubeState } from "../utils/cubeColors";


function createSafeStorage() {
  try {
    if (typeof localStorage !== "undefined" && localStorage != null) {
      const probe = "__cube_store_probe__";
      localStorage.setItem(probe, "1");
      localStorage.removeItem(probe);
      return localStorage;
    }
  } catch {
    // fall through to memory storage
  }

  const memory = new Map();
  return {
    getItem: (name) => memory.get(name) ?? null,
    setItem: (name, value) => {
      memory.set(name, value);
    },
    removeItem: (name) => {
      memory.delete(name);
    }
  };
}

function readSharedTheme() {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY);
  } catch {
    // Retain the current preference until storage becomes available again.
    return null;
  }
}

function getInitialDarkMode() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }

  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

const storageKey = "cube-store";
const storage = createSafeStorage();
let lastSnapshot = null;
const trackedStorage = {
  // Checking for a change must not mark it as consumed before Zustand reads it.
  peek(key) {
    return storage.getItem(key);
  },
  getItem(key) {
    lastSnapshot = trackedStorage.peek(key);
    return lastSnapshot;
  },
  setItem(key, value) {
    storage.setItem(key, value);
    lastSnapshot = value;
  },
  removeItem(key) {
    storage.removeItem(key);
    lastSnapshot = null;
  }
};

function refreshSharedState() {
  // Read the current snapshot, since storage events can arrive out of order.
  const snapshot = trackedStorage.peek(storageKey);
  if (snapshot !== null && snapshot !== lastSnapshot) {
    // Zustand catches parse failures and leaves the current practice state intact.
    useCubeStore.persist.rehydrate();
  }
}

// A background tab can take an action before receiving its storage event.
// Refresh before Immer computes an update, including increments and undo.
function withCurrentSnapshot(set) {
  return (...args) => {
    refreshSharedState();
    return set(...args);
  };
}

function syncPracticeTabs(initialize) {
  return (set, get, api) => {
    api.setState = withCurrentSnapshot(api.setState);
    return initialize(withCurrentSnapshot(set), get, api);
  };
}

export const useCubeStore = create(
  // Theme has its own shared key. Use the setter outside persist so a theme
  // change never writes a stale snapshot of moves or settings to cube-store.
  immer((setTheme, getState, api) =>
    persist(
      syncPracticeTabs((set, get) => ({
        // Cube state
        cubeState: createSolvedCubeState(),
        moveHistory: [],
        redoStack: [],

        // Session state
        sessionActive: false,
        connectionStatus: "disconnected",
        challengeMode: false,

        // UI state
        isDarkMode: getInitialDarkMode(),
        isAnimating: false,
        activeMove: "",
        hintText: "",
        latestInstruction: "",

        // Statistics
        statistics: {
          totalSessions: 0,
          countedSessions: 0,
          completedSessionMoves: 0,
          totalMoves: 0,
          totalTimeSeconds: 0,
          solvedCubes: 0,
          bestTime: null,
          averageTime: null,
          guidedAttempts: 0,
          guidedMatches: 0
        },

        // Tutorial
        tutorialMode: false,
        tutorialStep: 0,
        tutorialCompleted: false,

        // Settings
        settings: {
          autoRotate: false,
          soundEnabled: true,
          voiceEnabled: true,
          hapticsEnabled: true,
          highContrast: false,
          animationSpeed: 420,
          showHints: true
        },

        // Actions
        setCubeState: (state) => set({ cubeState: state }),

        applyMove: (move, source = "user", stateBefore = null, targetMove) => {
          set((state) => {
            state.moveHistory.push({
              move,
              source,
              timestamp: Date.now(),
              stateBefore: JSON.parse(JSON.stringify(stateBefore ?? state.cubeState))
            });
            state.redoStack = []; // Clear redo on new move
            state.statistics.totalMoves++;
            if (source === "user" && targetMove) {
              const stats = state.statistics;
              stats.guidedAttempts = (stats.guidedAttempts ?? 0) + 1;
              stats.guidedMatches = (stats.guidedMatches ?? 0) + Number(move === targetMove);
            }
          });
        },

        loadCubeState: (nextState) =>
          set({
            cubeState: nextState,
            moveHistory: [],
            redoStack: [],
            activeMove: ""
          }),

        undoMove: () => {
          const { moveHistory } = get();
          if (moveHistory.length === 0) return null;

          const lastMove = moveHistory[moveHistory.length - 1];
          set((state) => {
            state.redoStack.push(lastMove);
            state.moveHistory.pop();
            if (lastMove.stateBefore) {
              state.cubeState = lastMove.stateBefore;
            }
            if (state.statistics.totalMoves > 0) {
              state.statistics.totalMoves -= 1;
            }
          });
          return lastMove;
        },

        redoMove: () => {
          const { redoStack } = get();
          if (redoStack.length === 0) return null;

          const move = redoStack[redoStack.length - 1];
          set((state) => {
            state.moveHistory.push(move);
            state.redoStack.pop();
            state.statistics.totalMoves += 1;
          });
          return move;
        },

        resetCube: () =>
          set({
            cubeState: createSolvedCubeState(),
            moveHistory: [],
            redoStack: [],
            activeMove: ""
          }),

        setSessionActive: (active) => set({ sessionActive: active }),
        setConnectionStatus: (status) => set({ connectionStatus: status }),
        setChallengeMode: (enabled) => set({ challengeMode: enabled }),

        toggleDarkMode: () => setTheme({ isDarkMode: !get().isDarkMode }),
        refreshTheme: () => {
          const theme = readSharedTheme();
          if (theme === "dark" || theme === "light") setTheme({ isDarkMode: theme === "dark" });
        },

        setActiveMove: (move) => set({ activeMove: move, isAnimating: !!move }),
        setHintText: (text) => set({ hintText: text }),
        setLatestInstruction: (text) => set({ latestInstruction: text }),

        updateStatistics: (stats) =>
          set((state) => {
            Object.assign(state.statistics, stats);
          }),

        recordSessionComplete: (timeSeconds, moveCount, solved = false) =>
          set((state) => {
            state.statistics.totalSessions++;
            // Older saved sessions have no separate move count.
            if (Number.isSafeInteger(moveCount) && moveCount >= 0) {
              const stats = state.statistics;
              stats.countedSessions = (stats.countedSessions ?? 0) + 1;
              stats.completedSessionMoves = (stats.completedSessionMoves ?? 0) + moveCount;
            }
            state.statistics.totalTimeSeconds += timeSeconds;
            if (solved) {
              state.statistics.solvedCubes++;
              if (!state.statistics.bestTime || timeSeconds < state.statistics.bestTime) {
                state.statistics.bestTime = timeSeconds;
              }
            }

            const { totalTimeSeconds, totalSessions } = state.statistics;
            state.statistics.averageTime =
              Math.round((totalTimeSeconds / totalSessions) * 100) / 100;
          }),

        // Tutorial actions
        startTutorial: () => set({ tutorialMode: true, tutorialStep: 0 }),
        nextTutorialStep: () =>
          set((state) => {
            state.tutorialStep++;
            if (state.tutorialStep >= 8) {
              state.tutorialCompleted = true;
              state.tutorialMode = false;
            }
          }),
        skipTutorial: () => set({ tutorialMode: false, tutorialCompleted: true }),

        // Settings actions
        updateSettings: (newSettings) =>
          set((state) => {
            Object.assign(state.settings, newSettings);
          }),

        // Import/Export
        exportState: () => {
          const { cubeState, moveHistory, statistics } = get();
          return JSON.stringify({ cubeState, moveHistory, statistics }, null, 2);
        },

        importState: (json) => {
          try {
            const data = JSON.parse(json);
            if (data.cubeState) set({ cubeState: data.cubeState });
            if (data.moveHistory) set({ moveHistory: data.moveHistory });
            if (data.statistics) set({ statistics: data.statistics });
            return true;
          } catch (e) {
            console.error("Failed to import state:", e);
            return false;
          }
        }
      })),
      {
        name: storageKey,
        storage: createJSONStorage(() => trackedStorage),
        partialize: (state) => ({
          statistics: state.statistics,
          isDarkMode: state.isDarkMode,
          settings: state.settings,
          tutorialCompleted: state.tutorialCompleted
        }),
        merge: (persisted, current) => {
          const merged = { ...current, ...persisted };
          // Both lab and practice use this key for first paint in index.html.
          const theme = readSharedTheme();
          if (theme === "dark" || theme === "light") merged.isDarkMode = theme === "dark";
          return merged;
        }
      }
    )(setTheme, getState, api)
  )
);

if (typeof window !== "undefined") {
  const onStorage = (event) => {
    if (event.key === storageKey) refreshSharedState();
  };
  window.addEventListener("storage", onStorage);
  import.meta.hot?.dispose(() => window.removeEventListener("storage", onStorage));
}

// Selector hooks for performance
export const useCubeState = () => useCubeStore((state) => state.cubeState);
export const useMoveHistory = () => useCubeStore((state) => state.moveHistory);
export const useSessionStatus = () =>
  useCubeStore((state) => ({
    sessionActive: state.sessionActive,
    connectionStatus: state.connectionStatus
  }));
export const useSettings = () => useCubeStore((state) => state.settings);
export const useStatistics = () => useCubeStore((state) => state.statistics);
