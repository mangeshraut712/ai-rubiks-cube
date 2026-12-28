import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MultiplayerLobby from "./MultiplayerLobby";

let sockets;
beforeEach(() => {
  sockets = [];
  vi.stubGlobal("WebSocket", class {
    constructor() { sockets.push(this); }
    send(data) { this.request = JSON.parse(data); }
    close = vi.fn();
    deliver(message) { return act(async () => this.onmessage({ data: JSON.stringify(message) })); }
  });
  render(<MultiplayerLobby onClose={vi.fn()} onStartGame={vi.fn()} />);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const button = (name) => screen.getByRole("button", { name });
function join() {
  fireEvent.change(screen.getByLabelText("Room code"), { target: { value: "PLAY1234" } });
  fireEvent.click(button("Join room"));
  sockets.at(-1).onopen();
  return sockets.at(-1);
}

it("uses the assigned host role and retires the invitation when the peer leaves", async () => {
  const socket = join();
  await socket.deliver({ type: "joined", roomId: "PLAY1234", isHost: true, clientCount: 1 });
  expect(button("Start game")).toBeDisabled();
  await waitFor(() => expect(screen.getByText("PLAY1234")).toBeVisible());
  expect(button("Create room")).toBeDisabled();
  expect(screen.getByLabelText("Room code")).toBeDisabled();
  await socket.deliver({ type: "peer-left" });
  expect(screen.queryByText("PLAY1234")).toBeNull();
  expect(button("Create room")).toBeEnabled();
  expect(socket.close).toHaveBeenCalledOnce();
});

it("reports a rejected join immediately and ignores its close after retry", async () => {
  const rejected = join();
  await rejected.deliver({ type: "error", message: "Room is full" });
  expect(screen.getAllByText("Room is full").length).toBeGreaterThan(0);
  expect(rejected.close).toHaveBeenCalledOnce();
  const retry = join();
  await retry.deliver({ type: "joined", roomId: "PLAY1234", isHost: true, clientCount: 1 });
  act(() => rejected.onclose());
  expect(button("Disconnect")).toBeEnabled();
  expect(button("Create room")).toBeDisabled();
});

it("does not send a delayed offer into the next room", async () => {
  let finish;
  const offer = new Promise((resolve) => { finish = resolve; });
  const channel = { close: vi.fn(), readyState: "connecting" };
  vi.stubGlobal("RTCPeerConnection", class {
    createDataChannel() { return channel; }
    createOffer() { return offer; }
    async setLocalDescription() {}
    close() {}
  });
  const first = join();
  await first.deliver({ type: "joined", isHost: true });
  const negotiation = first.onmessage({ data: JSON.stringify({ type: "peer-joined" }) });
  fireEvent.click(button("Disconnect"));
  fireEvent.click(button("Create room"));
  const next = sockets.at(-1);
  next.onopen();
  await next.deliver({ type: "joined", isHost: true });
  await act(async () => {
    finish({ type: "offer", sdp: "old room" });
    await negotiation;
  });
  expect(next.request.type).toBe("join");
  expect(button("Start game")).toBeDisabled();
});
