import { EventEmitter } from "node:events";
import http from "node:http";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { CubeState } from "./cubeStateManager.js";

const { transport } = vi.hoisted(() => ({ transport: {} }));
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

    await send({ type: "move_applied", move: "R" });
    expect(history()).toEqual(["R"]);
    expect(messages.find((m) => m.type === "move_instruction"))
      .toMatchObject({ move: "R", source: "user" });
    const cube = new CubeState();
    if (reason === "scramble") cube.applyMove("F D");
    await send({ type: "cube_state_sync", reason, cubeState: cube.getSnapshot() });
    const startsAttempt = reason === "reset" || reason === "scramble";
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
      await send({ type: "move_applied", move: "R" });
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
