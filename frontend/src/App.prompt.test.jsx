import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import App from "./App";
import { SESSION_PROMPTS } from "./content/appContent";
import { useCubeStore } from "./store/cubeStore";

vi.mock("react-router-dom", async (original) => ({
  ...(await original()),
  useLoaderData: () => ({ connectionState: "online", live: { enabled: true } })
}));
vi.mock("./components/CubeViewer.jsx", () => ({ default: () => null }));
vi.mock("./hooks/useVoiceCommands", () => ({ useVoiceCommands: () => {} }));

vi.mock("./utils/webrtcHelpers", () => ({
  requestMediaStream: async () => ({ getTracks: () => [] }),
  startPcmCapture: () => ({ stop: () => {} }),
  captureVideoFrame: () => null
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useCubeStore.setState(useCubeStore.getInitialState());
});

async function connect({ ready = true } = {}) {
  let socket;
  const sent = [];
  const hints = [];
  class TestSocket {
    static OPEN = 1;
    readyState = 1;
    constructor() {
      socket = this;
    }
    send(data) {
      if (typeof data !== "string") return;
      const message = JSON.parse(data);
      if (message.type === "hint_request") hints.push(message);
      if (message.type === "user_text") sent.push(message.text);
    }
    close() {
      this.readyState = 3;
    }
  }
  vi.stubGlobal("WebSocket", TestSocket);
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  render(
    <MemoryRouter>
      <App routeView="live" />
    </MemoryRouter>
  );
  fireEvent.click(screen.getByRole("button", { name: "Start session" }));
  await waitFor(() => expect(socket?.onopen).toBeDefined());
  act(() => socket.onopen());
  if (ready) await act(async () =>
    socket.onmessage({ data: JSON.stringify({ type: "status", status: "connected" }) })
  );
  const input = screen.getByPlaceholderText(/^Ask Cubey to explain/);
  const type = (value) => fireEvent.change(input, { target: { value } });
  const send = () => fireEvent.click(screen.getByRole("button", { name: "Send" }));
  async function reconnect() {
    const previous = socket;
    act(() => previous.onclose());
    await waitFor(() => expect(socket).not.toBe(previous), { timeout: 3000 });
    act(() => socket.onopen());
    return socket;
  }
  return { input, type, send, sent, socket, reconnect, hints };
}

it("requests a camera-free hint only on the socket that announced demo mode", async () => {
  const { socket, reconnect, hints } = await connect({ ready: false });
  const ask = () => fireEvent.click(screen.getByRole("button", { name: /Request a hint/i }));
  const receive = (message) => act(async () => socket.onmessage({ data: JSON.stringify(message) }));

  ask();
  expect(hints).toEqual([]);
  expect(screen.getAllByText(/No video frame available yet for hint/).length).toBeGreaterThan(0);

  await receive({ type: "status", status: "demo_mode" });
  ask();
  expect(hints).toEqual([]);
  expect(screen.getAllByText(/demo session is starting/i).length).toBeGreaterThan(0);

  await receive({ type: "status", status: "connected" });
  ask();
  expect(hints).toEqual([{ type: "hint_request" }]);
  await receive({ type: "hint_response", text: "Demo hint: keep white on top." });
  expect(screen.getAllByText(/keep white on top/).length).toBeGreaterThan(0);

  const replacement = await reconnect();
  ask();
  expect(hints).toHaveLength(1);
  expect(screen.getAllByText(/No video frame available yet for hint/).length).toBeGreaterThan(0);

  const status = (value) => act(async () =>
    replacement.onmessage({ data: JSON.stringify({ type: "status", status: value }) })
  );
  await status("demo_mode");
  await receive({ type: "status", status: "connected" }); // Previous socket.
  ask();
  expect(hints).toHaveLength(1);
  await status("connected");
  ask();
  expect(hints).toEqual([{ type: "hint_request" }, { type: "hint_request" }]);
});

it("sends a suggestion without losing the question being edited", async () => {
  const { input, type, send, sent } = await connect();
  const draft = "How do I finish the middle layer?";
  type(draft);
  fireEvent.click(screen.getByRole("button", { name: SESSION_PROMPTS[0] }));
  expect(sent).toEqual([SESSION_PROMPTS[0]]);
  expect(input).toHaveValue(draft);
  send();
  expect(sent).toEqual([SESSION_PROMPTS[0], draft]);
  expect(input).toHaveValue("");
});

it.each(["R", "🧩"])("counts the limit in Unicode code points for %s", async (character) => {
  const { input, type, send, sent } = await connect();
  const limit = character.repeat(1200);
  type(limit + "U");
  send();
  expect(sent).toEqual([]);
  expect(input).toHaveValue(limit + "U");
  expect(input).toHaveAccessibleDescription(/1200/);
  type(" " + limit + " ");
  send();
  expect(sent).toEqual([limit]);
  expect(input).toHaveValue("");
});

it("keeps a draft if the socket closes just before Send", async () => {
  const { input, type, send, sent, socket, reconnect } = await connect();
  type("Next move?");
  socket.close();
  send();
  expect(sent).toEqual([]);
  expect(input).toHaveValue("Next move?");
  await reconnect();
  expect(input).toHaveValue("Next move?");
  expect(sent).toEqual([]);
  send();
  expect(sent).toEqual(["Next move?"]);
  expect(input).toHaveValue("");
});
