import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const readAsset = (name) => readFileSync(resolve("public", "legacy-2x2-solver", name), "utf8");

describe("legacy 2x2 Reset", () => {
  let window;

  beforeEach(async () => {
    vi.useFakeTimers();
    ({ window } = new JSDOM(readAsset("index.html"), {
      runScripts: "outside-only",
      url: "http://localhost/",
    }));
    window.CubeEngine = class {
      renderState() {}
    };
    const ready = new Promise((resolve) =>
      window.document.addEventListener("DOMContentLoaded", resolve, { once: true })
    );
    for (const script of ["cube-core.js", "solver.js", "a-star-solver.js", "app.js"]) {
      if (script === "solver.js") {
        const core = window.CubeCore2x2;
        window.CubeCore2x2 = { ...core, applyMove: vi.fn(core.applyMove) };
      }
      window.eval(readAsset(script));
    }
    await ready;
  });

  afterEach(() => {
    window?.close();
    vi.useRealTimers();
  });

  it("keeps the reset state and status after a pending scramble resumes", async () => {
    const { document, CubeCore2x2 } = window;
    document.getElementById("scrambleBtn").click();
    expect(document.getElementById("status").textContent).toContain("Scrambling");
    document.getElementById("resetBtn").click();
    const progressClosed = !document.getElementById("progressContainer").classList.contains("visible");
    await vi.runAllTimersAsync();

    expect(document.getElementById("status").textContent).toContain("Reset complete");
    expect(document.getElementById("stateDisplay").textContent).toBe(CubeCore2x2.SOLVED_STATE);
    expect(progressClosed).toBe(true);
  });

  it.each(["first progress", "mid-search"])("stops IDA* work on Reset at %s", async (when) => {
    const { document, CubeCore2x2 } = window;
    for (const move of "URFDL") document.querySelector(`[data-move="${move}"]`).click();
    document.getElementById("algorithm").value = "ids";
    CubeCore2x2.applyMove.mockClear();
    document.getElementById("solveBtn").click();
    expect(document.getElementById("status").textContent).toContain("IDA*");
    if (when === "mid-search") {
      for (let step = 0; step < 12 && CubeCore2x2.applyMove.mock.calls.length < 4000; step++) {
        await vi.advanceTimersToNextTimerAsync();
      }
      expect(CubeCore2x2.applyMove.mock.calls.length).toBeGreaterThanOrEqual(4000);
      expect(CubeCore2x2.applyMove.mock.calls.length).toBeLessThan(8200);
    }
    document.getElementById("resetBtn").click();
    CubeCore2x2.applyMove.mockClear();
    await vi.runAllTimersAsync();
    expect(CubeCore2x2.applyMove.mock.calls.length).toBe(0);
    expect(document.getElementById("status").textContent).toContain("Reset complete");
  });

  it("prevents queued solution moves from changing a reset cube", async () => {
    const { document, CubeCore2x2 } = window;
    document.querySelector('[data-move="R"]').click();
    document.querySelector('[data-move="U"]').click();
    document.getElementById("algorithm").value = "bfs";
    document.getElementById("solveBtn").click();
    await vi.advanceTimersByTimeAsync(0);
    expect(document.getElementById("status").textContent).toContain("Executing solution");
    expect(document.getElementById("stateDisplay").textContent).not.toBe(CubeCore2x2.SOLVED_STATE);

    document.getElementById("resetBtn").click();
    await vi.runAllTimersAsync();

    expect(document.getElementById("stateDisplay").textContent).toBe(CubeCore2x2.SOLVED_STATE);
    expect(document.getElementById("status").textContent).toContain("Reset complete");
  });
});
