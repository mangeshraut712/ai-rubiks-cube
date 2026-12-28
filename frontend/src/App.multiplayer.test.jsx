import React from "react";
import { createSolvedCubeState } from "./utils/cubeColors";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import App from "./App";
import { applyMoveToState } from "./utils/cubeLogic";
import { useCubeStore } from "./store/cubeStore";

vi.mock("react-router-dom", async (original) => ({
  ...(await original()),
  useLoaderData: () => ({ connectionState: "online", live: { enabled: true } })
}));
vi.mock("./components/CubeViewer.jsx", () => ({
  default: ({ activeMove }) => <div data-testid="viewer" data-turn={activeMove} />
}));
vi.mock("./hooks/useVoiceCommands", () => ({ useVoiceCommands: () => {} }));

const { room } = vi.hoisted(() => ({ room: {} }));
vi.mock("./hooks/useMultiplayer", () => ({
  useMultiplayer: () => {
    React.useEffect(() => room.disconnect, []);
    return room;
  }
}));

afterEach(() => {
  cleanup();
  delete room.peerState;
  delete room.room;
  useCubeStore.setState(useCubeStore.getInitialState());
});

it("starts both players on the transmitted scramble and keeps the channel mounted", async () => {
  Object.assign(room, {
    localId: "local", latency: 0, isConnected: true, connectionState: "connected", connect: vi.fn((id) => { room.room = { id, isHost: true }; }), disconnect: vi.fn(),
    sendGameState: vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
  });
  const app = <MemoryRouter><App routeView="multiplayer" /></MemoryRouter>;
  const host = render(app);
  fireEvent.click(await screen.findByRole("button", { name: "Create room" }));
  const start = screen.getByRole("button", { name: "Start game" });
  fireEvent.click(start);
  expect(useCubeStore.getState().cubeState).toEqual(createSolvedCubeState());
  expect(screen.getByRole("button", { name: "Start game" })).toBeEnabled();
  fireEvent.click(start);
  const packet = room.sendGameState.mock.calls[1][0];
  expect(packet.config.scramble).toHaveLength(20);
  const expected = packet.config.scramble.reduce(applyMoveToState, createSolvedCubeState());
  expect(useCubeStore.getState().cubeState).toEqual(expected);
  expect(screen.getByRole("button", { name: "Leave game" })).toBeEnabled();
  expect(fireEvent.keyDown(document.body, { key: "Tab" })).toBe(true);
  expect(room.disconnect).not.toHaveBeenCalled();
  host.unmount();
  expect(room.disconnect).toHaveBeenCalledTimes(1);
  room.disconnect.mockClear();
  delete room.room;
  useCubeStore.setState(useCubeStore.getInitialState());
  room.peerState = { type: "game-start", config: { mode: "race", scramble: Array(20).fill("Q") } };
  const guest = render(app);
  expect(await screen.findByRole("button", { name: "Join room" })).toBeDisabled();
  expect(useCubeStore.getState().cubeState).toEqual(createSolvedCubeState());
  room.peerState = packet;
  guest.rerender(<MemoryRouter><App routeView="multiplayer" /></MemoryRouter>);
  await waitFor(() => expect(useCubeStore.getState().cubeState).toEqual(expected));
  fireEvent.keyDown(window, { key: "u" });
  expect(useCubeStore.getState().cubeState).toEqual(applyMoveToState(expected, "U"));
  expect(room.disconnect).not.toHaveBeenCalled();
});

vi.mock("./utils/webrtcHelpers", () => ({
  requestMediaStream: async () => ({ getTracks: () => [] }),
  startPcmCapture: () => ({ stop: () => {} }),
  captureVideoFrame: () => null
}));

it("syncs a match scramble before the active coach processes the first move", async () => {
  let socket;
  const sent = [];
  vi.stubGlobal("WebSocket", class {
    static OPEN = 1;
    readyState = 1;
    constructor() { socket = this; }
    send(data) { if (typeof data === "string") sent.push(JSON.parse(data)); }
    close() {}
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  Object.assign(room, {
    localId: "local", latency: 0, isConnected: true, connectionState: "connected",
    connect: vi.fn((id) => { room.room = { id, isHost: true }; }), disconnect: vi.fn(), sendGameState: vi.fn().mockReturnValue(true)
  });
  useCubeStore.getState().setSessionActive(true);
  render(<MemoryRouter><App routeView="multiplayer" /></MemoryRouter>);
  await waitFor(() => expect(socket?.onopen).toBeDefined());
  act(() => socket.onopen());
  await act(async () => socket.onmessage({
    data: JSON.stringify({ type: "cube_state_update", cubeState: createSolvedCubeState() })
  }));
  fireEvent.click(await screen.findByRole("button", { name: "Create room" }));
  fireEvent.click(screen.getByRole("button", { name: "Start game" }));
  const scramble = room.sendGameState.mock.calls[0][0].config.scramble;
  const position = scramble.reduce(applyMoveToState, createSolvedCubeState());
  fireEvent.keyDown(window, { key: "r" });
  expect(sent.slice(-2)).toEqual([
    { type: "cube_state_sync", revision: 1, cubeState: position, reason: "scramble" },
    { type: "move_applied", revision: 2, move: "R" }
  ]);
  const cubeState = applyMoveToState(sent.at(-2).cubeState, "R");
  await act(async () => socket.onmessage({ data: JSON.stringify({ type: "cube_state_update", cubeState }) }));
  expect(useCubeStore.getState().cubeState).toEqual(applyMoveToState(position, "R"));
});
