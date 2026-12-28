import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createSolvedCubeState } from "../utils/cubeColors";
import { applyMoveToState } from "../utils/cubeLogic";
import { useCubeStore } from "./cubeStore";

function resetStore() {
  useCubeStore.setState({
    cubeState: createSolvedCubeState(),
    moveHistory: [],
    redoStack: [],
    activeMove: "",
    statistics: {
      totalSessions: 0,
      totalMoves: 0,
      totalTimeSeconds: 0,
      solvedCubes: 0,
      bestTime: null,
      averageTime: null,
      moveAccuracy: 100
    }
  });
}

describe("cube store history", () => {
  beforeEach(() => {
    resetStore();
  });

  it("undo restores the cube from before the move", () => {
    const before = createSolvedCubeState();
    const after = applyMoveToState(before, "R");

    useCubeStore.getState().applyMove("R", "user", before);
    useCubeStore.getState().setCubeState(after);
    expect(useCubeStore.getState().moveHistory[0].stateBefore).toEqual(before);

    useCubeStore.getState().undoMove();

    expect(useCubeStore.getState().cubeState).toEqual(before);
    expect(useCubeStore.getState().statistics.totalMoves).toBe(0);
  });

  it("redo reapplies the undone move from its saved state", () => {
    const before = createSolvedCubeState();
    useCubeStore.getState().applyMove("U", "user", before);
    useCubeStore.getState().setCubeState(applyMoveToState(before, "U"));

    useCubeStore.getState().undoMove();
    const redone = useCubeStore.getState().redoMove();

    expect(redone.stateBefore).toEqual(before);
    expect(applyMoveToState(redone.stateBefore, redone.move)).toEqual(applyMoveToState(before, "U"));
    expect(useCubeStore.getState().statistics.totalMoves).toBe(1);
  });

  it("clears undo history when a new cube state is loaded", () => {
    const before = createSolvedCubeState();
    useCubeStore.getState().applyMove("R", "user", before);
    useCubeStore.getState().loadCubeState(applyMoveToState(before, "F"));

    expect(useCubeStore.getState().moveHistory).toEqual([]);
    expect(useCubeStore.getState().undoMove()).toBeNull();
  });
});
describe("cube store statistics", () => {
  beforeEach(() => {
    resetStore();
  });

  it("keeps solve records separate from shorter unsolved sessions", () => {
    const { recordSessionComplete } = useCubeStore.getState();
    recordSessionComplete(30, 6, true);
    recordSessionComplete(5, 1, false);
    recordSessionComplete(20, 2, true);
    expect(useCubeStore.getState().statistics).toMatchObject({
      totalSessions: 3, totalTimeSeconds: 55, solvedCubes: 2, bestTime: 20
    });
  });

  it("averages completed session time without carrying forward rounding errors", () => {
    const durations = [...Array(5).fill(122), ...Array(8).fill(121), ...Array(3).fill(122)];
    for (const seconds of durations) {
      useCubeStore.getState().recordSessionComplete(seconds);
    }

    const { statistics } = useCubeStore.getState();
    expect(statistics.totalSessions).toBe(16);
    expect(statistics.totalTimeSeconds).toBe(1944);
    expect(statistics.bestTime).toBeNull();
    expect(statistics.averageTime).toBe(121.5);
  });
});

describe("practice tabs", () => {
  beforeEach(() => {
    useCubeStore.persist.clearStorage();
    useCubeStore.setState(useCubeStore.getInitialState(), true);
  });

  afterEach(() => {
    useCubeStore.persist.clearStorage();
  });

  function saveMovesElsewhere(totalMoves) {
    const snapshot = JSON.parse(localStorage.getItem("cube-store"));
    snapshot.state.statistics.totalMoves = totalMoves;
    localStorage.setItem("cube-store", JSON.stringify(snapshot));
  }

  it.each([false, true])("toggles the visible theme from %s before a delayed update", (initial) => {
    useCubeStore.setState({ isDarkMode: initial });
    const snapshot = JSON.parse(localStorage.getItem("cube-store"));
    snapshot.state.isDarkMode = !initial;
    snapshot.state.statistics.totalMoves = 3;
    localStorage.setItem("cube-store", JSON.stringify(snapshot));

    useCubeStore.getState().toggleDarkMode();

    const saved = JSON.parse(localStorage.getItem("cube-store")).state;
    expect(saved.isDarkMode).toBe(!initial);
    expect(saved.statistics.totalMoves).toBe(3);
    expect(useCubeStore.getState().isDarkMode).toBe(!initial);
  });

  it("keeps newer totals even before the storage event arrives", () => {
    saveMovesElsewhere(2);
    useCubeStore.getState().updateSettings({ autoRotate: true });
    const saved = JSON.parse(localStorage.getItem("cube-store")).state;
    expect(saved.statistics.totalMoves).toBe(2);
    expect(saved.settings.autoRotate).toBe(true);
    useCubeStore.getState().applyMove("R");
    expect(useCubeStore.getState().statistics.totalMoves).toBe(3);
  });

  it("seeds each practice tab test with default settings", () => {
    const saved = JSON.parse(localStorage.getItem("cube-store")).state;
    expect(saved.settings.autoRotate).toBe(false);
    expect(useCubeStore.getState().settings.autoRotate).toBe(false);
  });

  it("keeps local moves through malformed JSON and accepts the next valid snapshot", () => {
    useCubeStore.getState().applyMove("R");
    localStorage.setItem("cube-store", "{");
    useCubeStore.getState().applyMove("U");
    expect(useCubeStore.getState().statistics.totalMoves).toBe(2);
    saveMovesElsewhere(5);
    useCubeStore.getState().applyMove("F");
    expect(useCubeStore.getState().statistics.totalMoves).toBe(6);
    expect(useCubeStore.getState().moveHistory).toHaveLength(3);
  });

  it("refreshes shared stats without replacing the local move history or echoing writes", () => {
    useCubeStore.getState().applyMove("F");
    const history = useCubeStore.getState().moveHistory;
    saveMovesElsewhere(4);
    const saved = localStorage.getItem("cube-store");
    window.dispatchEvent(new StorageEvent("storage", { key: "cube-store", newValue: saved }));
    expect(useCubeStore.getState().statistics.totalMoves).toBe(4);
    expect(useCubeStore.getState().moveHistory).toBe(history);
    expect(localStorage.getItem("cube-store")).toBe(saved);
  });
});
