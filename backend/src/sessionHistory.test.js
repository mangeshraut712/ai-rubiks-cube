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
