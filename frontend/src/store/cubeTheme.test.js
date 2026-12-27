import { describe, expect, it } from "vitest";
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
});
