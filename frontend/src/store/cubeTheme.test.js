import { describe, expect, it, vi } from "vitest";
import { useCubeStore } from "./cubeStore";

describe("shared lab and practice theme", () => {
  it.each([
    ["dark", false, true],
    ["light", true, false],
    ["invalid", true, true],
    [null, false, false]
  ])("hydrates %s ahead of the legacy preference when valid", (theme, legacy, expected) => {
    useCubeStore.setState({ isDarkMode: legacy });
    if (theme !== null) localStorage.setItem("cubey-theme", theme);
    try {
      useCubeStore.persist.rehydrate();
      expect(useCubeStore.getState().isDarkMode).toBe(expected);
    } finally {
      localStorage.removeItem("cubey-theme");
    }
  });

  it("retains the current theme on a blocked read and accepts the next update", () => {
    const { isDarkMode, refreshTheme } = useCubeStore.getState();
    const blocked = vi.spyOn(window, "localStorage", "get").mockImplementationOnce(() => {
      throw new Error("Storage unavailable");
    });
    try {
      refreshTheme();
      expect(useCubeStore.getState().isDarkMode).toBe(isDarkMode);
    } finally {
      blocked.mockRestore();
    }
    try {
      localStorage.setItem("cubey-theme", isDarkMode ? "light" : "dark");
      refreshTheme();
      expect(useCubeStore.getState().isDarkMode).toBe(!isDarkMode);
    } finally {
      localStorage.removeItem("cubey-theme");
    }
  });

  it("does not overwrite newer practice data when toggling or refreshing the theme", () => {
    const { toggleDarkMode, refreshTheme, isDarkMode } = useCubeStore.getState();
    const newer = JSON.stringify({ state: { statistics: { totalMoves: 2 } }, version: 0 });
    localStorage.setItem("cube-store", newer);
    try {
      toggleDarkMode();
      expect(useCubeStore.getState().isDarkMode).toBe(!isDarkMode);
      expect(localStorage.getItem("cube-store")).toBe(newer);
      localStorage.setItem("cubey-theme", isDarkMode ? "dark" : "light");
      refreshTheme();
      expect(useCubeStore.getState().isDarkMode).toBe(isDarkMode);
      expect(localStorage.getItem("cube-store")).toBe(newer);
    } finally {
      localStorage.removeItem("cubey-theme");
      localStorage.removeItem("cube-store");
    }
  });
});
