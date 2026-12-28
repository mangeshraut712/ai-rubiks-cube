import { describe, it, expect, beforeEach, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import Statistics from "./Statistics";
import { useCubeStore } from "../store/cubeStore";

describe("Statistics time formatting", () => {
  beforeEach(() => {
    useCubeStore.setState({
      statistics: {
        totalSessions: 1,
        totalMoves: 10,
        totalTimeSeconds: 119.7,
        solvedCubes: 1,
        bestTime: 119.7,
        averageTime: 119.7,
        moveAccuracy: 100
      }
    });
  });

  it("carries rounded seconds into the minute instead of showing 1:60", () => {
    render(<Statistics onClose={() => {}} />);
    expect(screen.getByText("No guided attempts yet")).toBeTruthy();
    expect(screen.queryByText("100%")).toBeNull();
    expect(screen.queryAllByText("1:60")).toHaveLength(0);
    expect(screen.getAllByText("2:00").length).toBeGreaterThan(0);
  });

  it.each([[6009, "0:59"], [6010, "1:00"]])(
    "rounds %i seconds across 101 sessions once in both displays",
    (total, expected) => {
      const store = useCubeStore.getState();
      store.updateStatistics({ totalSessions: 100, totalTimeSeconds: total - 60 });
      store.recordSessionComplete(60, 0);
      render(<Statistics onClose={() => {}} />);
      expect(screen.getByText("Average session time").parentElement).toHaveTextContent(expected);
      expect(screen.getByText("Average session " + expected)).toBeInTheDocument();
    }
  );

  it("excludes legacy totals and practice turns from completed session averages", () => {
    const view = render(<Statistics onClose={() => {}} />);
    expect(screen.getByText("No recorded session move counts")).toBeTruthy();
    view.unmount();
    const store = useCubeStore.getState();
    store.recordSessionComplete(15, 2);
    for (let i = 0; i < 3; i++) store.applyMove("R", "user");
    const updated = render(<Statistics onClose={() => {}} />);
    expect(screen.getByText("2 average moves per session")).toBeTruthy();
    updated.unmount();
    store.recordSessionComplete(10, 0);
    render(<Statistics onClose={() => {}} />);
    expect(screen.getByText("1 average move per session")).toBeTruthy();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    try {
      fireEvent.click(screen.getByRole("button", { name: /Reset local statistics/ }));
      expect(screen.getByText("No recorded session move counts")).toBeTruthy();
      expect(useCubeStore.getState().statistics.completedSessionMoves).toBe(0);
    } finally {
      confirm.mockRestore();
    }
  });
});
