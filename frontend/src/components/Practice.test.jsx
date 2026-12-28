import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import App from "../App";
import { useCubeStore } from "../store/cubeStore";
import { applyMovesToState } from "../utils/cubeLogic";
import { drills, isSolved, prepareDrill } from "../utils/practice";

vi.mock("./CubeViewer", () => ({
  default: ({ activeMove }) => <div data-turn={activeMove}>3D canvas</div>
}));

const button = (name) => screen.getByRole("button", { name });
const click = (name) => fireEvent.click(button(name));
const cube = () => useCubeStore.getState().cubeState;

describe("3×3 practice", () => {
  beforeEach(() => {
    useCubeStore.setState(useCubeStore.getInitialState());
    const router = createMemoryRouter([{ path: "/", element: <App /> }]);
    render(<RouterProvider router={router} />);
  });

  it("plays one short click per enabled turn and leaves muted turns silent", () => {
    const close = vi.fn().mockResolvedValue();
    const start = vi.fn();
    const samples = new Float32Array(960);
    const original = window.AudioContext;
    const create = vi.fn();
    window.AudioContext = class {
      constructor() { create(); }
      sampleRate = 48000;
      state = "running";
      createBuffer() { return { getChannelData: () => samples }; }
      createBufferSource() { return { connect: vi.fn(), start }; }
      close = close;
    };
    try {
      const toggle = (soundEnabled) => act(() => useCubeStore.getState().updateSettings({ soundEnabled }));
      toggle(false);
      click("R Right");
      expect(create).not.toHaveBeenCalled();
      toggle(true);
      click("R Right");
      expect(start).toHaveBeenCalledTimes(1);
      expect(samples.some((value) => value !== 0)).toBe(true);
      click("F Front");
      expect(create).toHaveBeenCalledTimes(1);
      toggle(false);
      click("F Front");
      expect(start).toHaveBeenCalledTimes(2);
      expect(close).toHaveBeenCalledTimes(1);
      expect(useCubeStore.getState().moveHistory).toHaveLength(4);
    } finally {
      window.AudioContext = original;
    }
  });

  it("still turns the cube when the device refuses audio", () => {
    const original = window.AudioContext;
    window.AudioContext = class {
      constructor() { throw new Error("Audio unavailable"); }
      createBuffer() {}
    };
    try {
      const before = cube();
      click("R Right");
      expect(cube()).toEqual(applyMovesToState(before, ["R"]));
    } finally {
      window.AudioContext = original;
    }
  });

  it("grades only turns with a current drill target and keeps incorrect attempts after undo", async () => {
    click("R Right");
    click("Start drill");
    click("F Front");
    expect(useCubeStore.getState().statistics).toMatchObject({ guidedAttempts: 1, guidedMatches: 0 });
    click("R Right");
    click("Undo");
    click("Undo");
    click("R Right");
    expect(useCubeStore.getState().statistics).toMatchObject({ guidedAttempts: 2, guidedMatches: 1 });
    click("Statistics");
    await waitFor(() => expect(screen.getByText("50%")).toBeVisible());
  });

  it.each(drills)("sets up $name so its exact sequence returns to solved", (drill) => {
    const state = prepareDrill(drill);
    expect(isSolved(state)).toBe(false);
    expect(isSolved(applyMovesToState(state, drill.moves))).toBe(true);
  });

  it("keeps the turn visible when redo has nothing to restore", () => {
    click("R Right");
    fireEvent.keyDown(window, { key: "y", ctrlKey: true });
    expect(screen.getByText("3D canvas")).toHaveAttribute("data-turn", "R");
    click("Undo");
    expect(screen.getByText("3D canvas")).toHaveAttribute("data-turn", "");
  });

  it.each(["Reset cube", "Start drill"])("clears a pending double turn on %s", (action) => {
    fireEvent.keyDown(window, { key: "2" });
    click(action);
    const initial = cube();
    fireEvent.keyDown(button("R Right"), { key: "r" });
    expect(useCubeStore.getState().moveHistory[0].move).toBe("R");
    expect(cube()).toEqual(applyMovesToState(initial, ["R"]));

    fireEvent.keyDown(window, { key: "2" });
    fireEvent.keyDown(window, { key: "u" });
    expect(cube()).toEqual(applyMovesToState(initial, ["R", "U2"]));
  });

  it("preserves a pending double turn when the same cube is echoed back", () => {
    const initial = cube();
    fireEvent.keyDown(window, { key: "2" });
    const echo = Object.fromEntries(Object.entries(structuredClone(initial)).reverse());
    act(() => useCubeStore.getState().setCubeState(echo));
    fireEvent.keyDown(window, { key: "r" });

    expect(useCubeStore.getState().moveHistory[0].move).toBe("R2");
    expect(cube()).toEqual(applyMovesToState(initial, ["R2"]));
  });

  it.each([
    ["F Front", []],
    ["Undo", ["F Front"]],
    ["Redo", ["F Front", "Undo"]],
    ["Restart drill", ["Start drill"]]
  ])("clears a pending double turn after clicking %s", (action, setup) => {
    setup.forEach(click);
    fireEvent.keyDown(window, { key: "2" });
    click(action);
    const initial = cube();
    fireEvent.keyDown(window, { key: "r" });
    expect(useCubeStore.getState().moveHistory.at(-1).move).toBe("R");
    expect(cube()).toEqual(applyMovesToState(initial, ["R"]));
  });

  it("clears a pending double turn when a session sends changed stickers", () => {
    const updated = applyMovesToState(cube(), ["U"]);
    fireEvent.keyDown(window, { key: "2" });
    act(() => useCubeStore.getState().setCubeState(updated));
    fireEvent.keyDown(window, { key: "r" });
    expect(useCubeStore.getState().moveHistory[0].move).toBe("R");
    expect(cube()).toEqual(applyMovesToState(updated, ["R"]));
  });

  it("mixes face clicks and keyboard turns, including doubles, without breaking undo", () => {
    click("Double");
    click("R2 Right");
    const afterDouble = cube();
    expect(isSolved(afterDouble)).toBe(false);
    fireEvent.keyDown(button("R2 Right"), { key: "2" });
    fireEvent.keyDown(button("R2 Right"), { key: "r" });
    expect(isSolved(cube())).toBe(true);
    click("Undo");
    expect(cube()).toEqual(afterDouble);
    click("Redo");
    expect(isSolved(cube())).toBe(true);
    click("Undo");
    click("Prime");
    click("R' Right");
    expect(button("Redo")).toBeDisabled();
    click("R' Right");
    expect(isSolved(cube())).toBe(true);
  });

  it("recovers after going off sequence and supports replaying a completed drill", () => {
    click("Start drill");
    const initial = cube();
    click("F Front");
    expect(screen.getByText(/Off sequence. Undo/)).toBeVisible();
    click("Undo move");
    click("Play R");
    click("U Up");
    click("Play R'");
    expect(screen.getByText(/Solved!/)).toBeVisible();
    expect(isSolved(cube())).toBe(true);
    click("Repeat drill");
    expect(cube()).toEqual(initial);
    expect(button("Undo")).toBeDisabled();
    click("Scramble");
    expect(button("Start drill")).toBeEnabled();
    expect(isSolved(cube())).toBe(false);
    click("Reset cube");
    expect(isSolved(cube())).toBe(true);
  });

  it("exposes all 54 sticker values in flat view and keeps them in sync", () => {
    click("Flat view");
    const net = screen.getByRole("img");
    const solved = net.getAttribute("aria-label");
    expect(net.querySelectorAll("span")).toHaveLength(54);
    click("U Up");
    expect(net.getAttribute("aria-label")).not.toEqual(solved);
    click("Undo");
    expect(net.getAttribute("aria-label")).toEqual(solved);
    click("3D view");
    expect(screen.getByText("3D canvas")).toBeVisible();
  });
});
