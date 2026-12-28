import kociemba from "kociemba";
import { EventEmitter } from "node:events";
import http from "node:http";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { CubeState } from "./cubeStateManager.js";

const { transport } = vi.hoisted(() => ({ transport: {} }));
vi.mock("kociemba", async (importOriginal) => {
  const { default: engine } = await importOriginal();
  return { default: { solve: vi.fn((position) => engine.solve(position)) } };
});
vi.mock("./signalingServer.js", () => ({ default: class {} }));
vi.mock("ws", async () => {
  const { EventEmitter } = await import("node:events");
  return {
    default: { OPEN: 1 },
    WebSocketServer: class extends EventEmitter {
      clients = new Set();
      constructor() {
        super();
        transport.server = this;
      }
    }
  };
});

beforeAll(async () => {
  vi.useFakeTimers();
  vi.stubEnv("DEMO_MODE", "true");
  vi.stubEnv("GEMINI_API_KEY", "");
  vi.spyOn(http.Server.prototype, "listen").mockReturnThis();
  await import("./server.js");
});

afterAll(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it.each(["reset", "scramble", "undo", "redo", "manual"])(
  "sends the correct move history after %s on the same connection",
  async (reason) => {
    const messages = [];
    const ws = Object.assign(new EventEmitter(), {
      readyState: 1,
      send: (data) => messages.push(JSON.parse(data))
    });
    const [connect] = transport.server.listeners("connection");
    await connect(ws, { socket: { remoteAddress: "127.0.0.1" } });
    const [receive] = ws.listeners("message");
    const send = (message) => receive(JSON.stringify(message), false);
    const history = () => messages.filter((m) => m.type === "move_history_update")
      .at(-1).moveHistory.map((entry) => entry.move);

    await send({ type: "move_applied", move: "R", revision: 1 });
    expect(messages.slice(-2).map((m) => m.revision)).toEqual([1, 1]);
    expect(history()).toEqual(["R"]);
    expect(messages.find((m) => m.type === "move_instruction"))
      .toMatchObject({ move: "R", source: "user" });
    const cube = new CubeState();
    if (reason === "scramble") cube.applyMove("F D");
    await send({ type: "cube_state_sync", reason, cubeState: cube.getSnapshot(), revision: 2 });
    expect(messages.at(-1).revision).toBe(2);
    const startsAttempt = reason === "reset" || reason === "scramble";
    if (startsAttempt) expect(messages.at(-2).revision).toBe(2);
    expect(history()).toEqual(startsAttempt ? [] : ["R"]);
    await send({ type: "move_applied", move: "U" });
    expect(history()).toEqual(startsAttempt ? ["U"] : ["R", "U"]);
    cube.applyMove("U");
    expect(messages.filter((m) => m.type === "cube_state_update").at(-1).cubeState)
      .toEqual(cube.getSnapshot());

    // A rejected reset must not advance the boundary.
    await send({ type: "cube_state_sync", reason: "reset", cubeState: {} });
    expect(messages.at(-1).type).toBe("error");
    await send({ type: "move_applied", move: "F" });
    expect(history()).toEqual(startsAttempt ? ["U", "F"] : ["R", "U", "F"]);
    ws.emit("close");
  }
);

it.each(["reset", "scramble", "undo", "redo", "challenge", "rejected"])(
  "only cancels pending playback for an accepted replacement (%s)",
  async (reason) => {
    // Silence the demo coach's scheduled hints while leaving playback intervals running.
    const timeout = vi.spyOn(globalThis, "setTimeout").mockImplementation(() => 0);
    const messages = [];
    const ws = Object.assign(new EventEmitter(), {
      readyState: 1,
      send: (data) => messages.push(JSON.parse(data))
    });
    try {
      const [connect] = transport.server.listeners("connection");
      await connect(ws, { socket: { remoteAddress: "127.0.0.1" } });
      const [receive] = ws.listeners("message");
      const send = (message) => receive(JSON.stringify(message), false);
      await send({ type: "move_applied", move: "R", revision: 7 });
      await send({ type: "auto_solve" });
      vi.advanceTimersByTime(reason === "undo" ? 1900 : 500);
      const cube = new CubeState();
      if (reason === "scramble") cube.applyMove("F");
      const rejected = reason === "rejected";
      if (reason === "challenge") {
        await send({ type: "challenge_mode", enabled: true });
        cube.replaceState(messages.filter((m) => m.type === "cube_state_update").at(-1).cubeState);
      } else {
        await send({
          type: "cube_state_sync",
          reason: rejected ? "reset" : reason,
          cubeState: rejected ? {} : cube.getSnapshot()
        });
      }
      vi.advanceTimersByTime(3600);
      if (reason === "challenge") {
        const history = messages.filter((m) => m.type === "move_history_update").at(-1);
        expect(history.moveHistory).toEqual([]);
      }
      if (rejected || reason === "undo") {
        const step = messages.findIndex((m) => m.autoSolve);
        expect(messages.slice(step, step + 3).map((m) => m.revision)).toEqual([7, 7, 7]);
      }
      const types = messages.map((m) => m.type);
      expect(types.includes("solve_complete")).toBe(rejected);
      expect(types.includes("solve_cancelled")).toBe(!rejected);
      expect(messages.filter((m) => m.autoSolve)).toHaveLength(rejected || reason === "undo" ? 1 : 0);
      await send({ type: "move_applied", move: "U" });
      cube.applyMove("U");
      expect(messages.filter((m) => m.type === "cube_state_update").at(-1).cubeState)
        .toEqual(cube.getSnapshot());
    } finally {
      ws.emit("close");
      timeout.mockRestore();
    }
  }
);

it.each(["demo", "solver failure", "playback failure", "missed step", "manual turn"])(
  "reports the actual Auto Solve outcome with the demo coach running (%s)",
  async (scenario) => {
    const messages = [];
    const ws = Object.assign(new EventEmitter(), {
      readyState: 1,
      send: (data) => messages.push(JSON.parse(data))
    });
    const [connect] = transport.server.listeners("connection");
    await connect(ws, { socket: { remoteAddress: "127.0.0.1" } });
    const [receive] = ws.listeners("message");
    const send = (message) => receive(JSON.stringify(message), false);
    const fail = () => { throw new Error("Fixture failure"); };
    let fault;
    try {
      vi.advanceTimersByTime(250);
      const step = messages.findIndex((m) => m.type === "move_instruction");
      expect(messages.slice(step, step + 3).map((m) => m.revision)).toEqual([0, 0, 0]);
      expect(messages.filter((m) => m.type === "move_instruction").map((m) => m.move)).toEqual(["R"]);
      if (scenario === "solver failure") fault = vi.spyOn(CubeState.prototype, "toFaceString").mockImplementationOnce(fail);
      await send({ type: "auto_solve" });
      if (scenario === "playback failure") fault = vi.spyOn(CubeState.prototype, "applyMove").mockImplementationOnce(fail);
      if (scenario === "missed step") fault = vi.spyOn(CubeState.prototype, "applyMove").mockImplementationOnce(() => {});
      if (scenario === "manual turn") await send({ type: "move_applied", move: "F" });
      vi.advanceTimersByTime(8000);
      const result = new CubeState();
      result.replaceState(messages.filter((m) => m.type === "cube_state_update").at(-1).cubeState);
      expect(result.isSolved()).toBe(scenario === "demo");
      if (scenario === "manual turn") expect(messages.some((m) => m.autoSolve)).toBe(false);
      if (scenario === "missed step" || scenario === "playback failure") {
        expect(messages).toContainEqual(expect.objectContaining({ type: "error", code: "solve_failed" }));
      }
      expect(messages.filter((m) => m.type === "solve_complete")).toHaveLength(scenario === "demo" ? 1 : 0);
      expect(messages.filter((m) => m.type === "solve_cancelled")).toHaveLength(scenario === "demo" ? 0 : 1);
    } finally {
      fault?.mockRestore();
      ws.emit("close");
    }
  }
);

it.each(["solved", "scrambled", "empty", "wrong"])(
  "only presents a replayable solution preview (%s)", async (scenario) => {
    const messages = [];
    const ws = Object.assign(new EventEmitter(), {
      readyState: 1,
      send: (data) => messages.push(JSON.parse(data))
    });
    const [connect] = transport.server.listeners("connection");
    await connect(ws, { socket: { remoteAddress: "127.0.0.1" } });
    const [receive] = ws.listeners("message");
    const send = (message) => receive(JSON.stringify(message), false);
    let solver;
    try {
      const board = new CubeState();
      if (scenario !== "solved") board.applyMove("R U");
      await send({ type: "cube_state_sync", cubeState: board.getSnapshot(), reason: "scramble" });
      messages.length = 0;
      if (scenario === "empty" || scenario === "wrong") {
        solver = kociemba.solve.mockReturnValueOnce(scenario === "empty" ? "" : "F");
      }
      await send({ type: "solve_request" });
      if (solver) {
        expect(messages.map((m) => m.type)).toEqual(["error"]);
        expect(messages[0].code).toBe("solve_failed");
        return;
      }
      expect(messages.map((m) => m.type)).toEqual(["solution_response", "text_response"]);
      const { solution } = messages[0];
      expect(messages[1].text).toContain(solution.length ? solution.join(" ") : "already solved");
      if (solution.length) board.applyMove(solution.join(" "));
      expect(board.isSolved()).toBe(true);
    } finally {
      solver?.mockReset();
      ws.emit("close");
    }
  }
);
