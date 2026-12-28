import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useMultiplayer } from "./useMultiplayer";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("negotiates once when the guest arrives after the host has joined", async () => {
  const sockets = [];
  const peers = [];
  const channel = { readyState: "connecting", close() {}, send: vi.fn() };
  vi.stubGlobal("WebSocket", class {
    messages = [];
    constructor() { sockets.push(this); }
    send(data) { this.messages.push(JSON.parse(data)); }
    deliver(message) { return this.onmessage({ data: JSON.stringify(message) }); }
    close() {}
  });
  vi.stubGlobal("RTCSessionDescription", class {
    constructor(description) { Object.assign(this, description); }
  });
  vi.stubGlobal("RTCPeerConnection", class {
    constructor() { peers.push(this); }
    createDataChannel() { return channel; }
    async createOffer() { return { type: "offer", sdp: "host" }; }
    async createAnswer() { return { type: "answer", sdp: "guest" }; }
    async setLocalDescription(description) { this.local = description; }
    async setRemoteDescription(description) { this.remote = description; }
    close() {}
  });

  const roomId = "TESTROOM";
  async function join(isHost) {
    const player = renderHook(useMultiplayer);
    await act(async () => {
      const connected = player.result.current.connect(roomId);
      const socket = sockets.at(-1);
      socket.onopen();
      await socket.deliver({ type: "joined", roomId, isHost, clientCount: sockets.length });
      await connected;
    });
    return { socket: sockets.at(-1), player };
  }

  const { socket: host, player } = await join(true);
  expect(host.messages.map((m) => m.type)).toEqual(["join"]);
  const { socket: guest } = await join(false);
  await act(async () => {
    await host.deliver({ type: "peer-joined", clientCount: 2 });
    await host.deliver({ type: "peer-joined", clientCount: 2 });
    expect(host.messages.map((m) => m.type)).toEqual(["join", "offer"]);
    await guest.deliver(host.messages[1]);
    expect(guest.messages.map((m) => m.type)).toEqual(["join", "answer"]);
    await host.deliver(guest.messages[1]);
  });
  expect(peers).toHaveLength(2);
  const sender = peers.find((peer) => peer.local.type === "offer");
  const receiver = peers.find((peer) => peer.local.type === "answer");
  expect(receiver.remote).toEqual(sender.local);
  expect(sender.remote).toEqual(receiver.local);
  expect(receiver.ondatachannel).toBeTypeOf("function");

  sender.connectionState = "connected";
  act(() => sender.onconnectionstatechange());
  expect(player.result.current.isConnected).toBe(false);
  expect(player.result.current.sendGameState({})).toBe(false);
  channel.readyState = "open";
  act(() => channel.onopen());
  expect(player.result.current.isConnected).toBe(true);
  expect(player.result.current.sendGameState({})).toBe(true);
  channel.readyState = "closed";
  act(() => channel.onclose());
  expect(player.result.current.isConnected).toBe(false);
  expect(player.result.current.sendGameState({})).toBe(false);
  expect(channel.send).toHaveBeenCalledTimes(1);
});
