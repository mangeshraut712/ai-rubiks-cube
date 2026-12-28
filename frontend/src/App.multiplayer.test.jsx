import React from "react";
import { createSolvedCubeState } from "./utils/cubeColors";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  useCubeStore.setState(useCubeStore.getInitialState());
});

it("starts both players on the transmitted scramble and keeps the channel mounted", async () => {
  Object.assign(room, {
    localId: "local", latency: 0, isConnected: true, connectionState: "connected", connect: vi.fn(), disconnect: vi.fn(),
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
  expect(room.disconnect).not.toHaveBeenCalled();
  host.unmount();
  expect(room.disconnect).toHaveBeenCalledTimes(1);
  room.disconnect.mockClear();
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
