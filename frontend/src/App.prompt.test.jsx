import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import App from "./App";
import { SESSION_PROMPTS } from "./content/appContent";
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

const stopCapture = vi.hoisted(() => vi.fn());
vi.mock("./utils/webrtcHelpers", () => ({
  requestMediaStream: async () => ({ getTracks: () => [] }),
  startPcmCapture: () => ({ stop: stopCapture }),
  captureVideoFrame: () => null
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useCubeStore.setState(useCubeStore.getInitialState());
});

it("changes theme without replacing another tab's moves or importing its history", () => {
  useCubeStore.setState({ isDarkMode: false });
  const view = render(<MemoryRouter><App routeView="practice" /></MemoryRouter>);
  const saved = JSON.parse(localStorage.getItem("cube-store"));
  const localMoves = useCubeStore.getState().statistics.totalMoves;
  saved.state.statistics.totalMoves = localMoves + 2;
  localStorage.setItem("cube-store", JSON.stringify(saved));
  try {
    fireEvent.click(screen.getByRole("button", { name: "Dark mode" }));
    expect(localStorage.getItem("cube-store")).toBe(JSON.stringify(saved));
    localStorage.setItem("cubey-theme", "light");
    act(() => window.dispatchEvent(new StorageEvent("storage", {
      key: "cubey-theme", newValue: "light"
    })));
    expect(useCubeStore.getState().statistics.totalMoves).toBe(localMoves);
    expect(document.documentElement.dataset.theme).toBe("light");
  } finally {
    view.unmount();
    localStorage.removeItem("cubey-theme");
  }
});

it("keeps a lab tab's theme when practice changes contrast", () => {
  useCubeStore.setState({ isDarkMode: false });
  const view = render(<MemoryRouter><App routeView="practice" /></MemoryRouter>);
  try {
    localStorage.removeItem("cube-store");
    localStorage.setItem("cubey-theme", "dark");
    act(() => window.dispatchEvent(new StorageEvent("storage", {
      key: "cubey-theme", newValue: "dark"
    })));
    expect(localStorage.getItem("cube-store")).toBeNull();
    expect(document.documentElement.dataset.theme).toBe("dark");
    act(() => useCubeStore.getState().updateSettings({ highContrast: true }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem("cubey-theme")).toBe("dark");
  } finally {
    view.unmount();
    localStorage.removeItem("cubey-theme");
    document.documentElement.classList.remove("dark", "high-contrast");
  }
});

// Avoid computing every button's accessible name on every session export.
function sessionButton(label) {
  const button = screen.getByText(label, { selector: "button" });
  expect(button).toHaveAccessibleName(label);
  return button;
}

async function connect({ ready = true, router, practice = [], initialBoard = !practice.length } = {}) {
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
  render(router ? <RouterProvider router={router} /> : (
    <MemoryRouter>
      <App routeView="live" />
    </MemoryRouter>
  ));
  for (const key of practice) fireEvent.keyDown(window, { key });
  fireEvent.click(sessionButton("Start session"));
  await waitFor(() => expect(socket?.onopen).toBeDefined());
  act(() => socket.onopen());
  if (ready) await act(async () =>
    socket.onmessage({ data: JSON.stringify({ type: "status", status: "connected" }) })
  );
  if (ready && initialBoard) await act(async () => socket.onmessage({
    data: JSON.stringify({ type: "cube_state_update", cubeState: useCubeStore.getState().cubeState })
  }));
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

function captureDownloads() {
  const create = vi.fn(() => "blob:session");
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = create;
    static revokeObjectURL() {}
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  return async () => {
    fireEvent.click(sessionButton("Download session JSON"));
    const reader = new FileReader();
    const json = await new Promise((resolve, reject) => {
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsText(create.mock.calls.at(-1)[0]);
    });
    return JSON.parse(json);
  };
}

it("exports only current session turns even when practice has a history", async () => {
  useCubeStore.getState().applyMove("R", "user");
  useCubeStore.getState().applyMove("R", "user");
  const { socket } = await connect();
  const download = captureDownloads();
  expect((await download()).moveHistory).toEqual([]);
  expect(screen.getAllByText("0 moves").length).toBeGreaterThan(0);
  for (const moveHistory of [[{ move: "U" }], []]) {
    await act(async () => socket.onmessage({
      data: JSON.stringify({ type: "move_history_update", moveHistory })
    }));
    expect((await download()).moveHistory).toEqual(moveHistory);
  }
});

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
  const replacement = await reconnect();
  send();
  expect(sent).toEqual([]);
  expect(input).toHaveValue("Next move?");
  await act(async () => replacement.onmessage({ data: JSON.stringify({
    type: "cube_state_update", cubeState: useCubeStore.getState().cubeState
  }) }));
  expect(input).toHaveValue("Next move?");
  expect(sent).toEqual([]);
  send();
  expect(sent).toEqual(["Next move?"]);
  expect(input).toHaveValue("");
});

it.each(["practice", "live"])("returns focus to a pointer opener in %s", async (routeView) => {
  render(
    <MemoryRouter>
      <App routeView={routeView} />
    </MemoryRouter>
  );
  for (const name of ["Statistics", "Settings"]) {
    const opener = screen.getByRole("button", { name });
    // A click without a preceding focus event mirrors WebKit pointer activation.
    fireEvent.click(opener);
    fireEvent.keyDown(await screen.findByRole("dialog"), { key: "Escape" });
    expect(document.activeElement).toBe(opener);
  }
});

it("exports distinct tutor directions in order while suppressing equivalent repeats", async () => {
  const { socket } = await connect();
  const download = captureDownloads();
  for (const text of ["Turn R", "Turn R′", "Turn R’", "Turn R then U", "右へ", "左へ", "左へ"]) {
    await act(async () => socket.onmessage({ data: JSON.stringify({ type: "text_response", text }) }));
  }
  expect((await download()).transcript.map((entry) => entry.text)).toEqual([
    "Turn R", "Turn R′", "Turn R then U", "右へ", "左へ"
  ]);
});

it("keeps manual moves available before starting a session", async () => {
  render(<MemoryRouter><App routeView="live" /></MemoryRouter>);
  expect(screen.getByRole("button", { name: /Solve preview/i }).disabled).toBe(true);
  const solve = screen.getByRole("button", { name: /Auto solve/i });
  fireEvent.keyDown(window, { key: "r" });
  fireEvent.click(solve);
  fireEvent.keyDown(window, { key: "u" });
  expect(useCubeStore.getState().moveHistory.map((entry) => entry.move)).toEqual(["R", "U"]);
  expect(solve.disabled).toBe(true);
  const download = captureDownloads();
  expect((await download()).moveHistory).toEqual([]);
});

it("locks manual moves only for an accepted solve on the current connection", async () => {
  const { socket } = await connect();
  const solve = screen.getByRole("button", { name: /Auto solve/i });
  const send = vi.spyOn(socket, "send");
  socket.readyState = 3;
  fireEvent.click(solve);
  fireEvent.keyDown(window, { key: "r" });
  expect(useCubeStore.getState().moveHistory).toHaveLength(1);
  socket.readyState = 1;
  fireEvent.click(solve);
  expect(send).toHaveBeenCalledWith(JSON.stringify({ type: "auto_solve" }));
  expect(solve.disabled).toBe(true);
  fireEvent.keyDown(window, { key: "u" });
  expect(useCubeStore.getState().moveHistory).toHaveLength(1);
  act(() => socket.onclose());
  fireEvent.keyDown(window, { key: "f" });
  expect(useCubeStore.getState().moveHistory.map((entry) => entry.move)).toEqual(["R", "F"]);
});

it("releases manual turns after cancelled playback without claiming success", async () => {
  const { socket } = await connect();
  const download = captureDownloads();
  const solve = screen.getByRole("button", { name: /Auto solve/i });
  fireEvent.click(solve);
  expect(solve.disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: /Reset cube/i }));
  await act(async () => socket.onmessage({ data: JSON.stringify({ type: "solve_cancelled" }) }));
  fireEvent.keyDown(window, { key: "u" });
  expect(useCubeStore.getState().moveHistory.map((entry) => entry.move)).toEqual(["U"]);
  expect((await download()).transcript).toEqual([]);
});

it("hides existing and incoming hints without losing the session record", async () => {
  const { socket } = await connect();
  const download = captureDownloads();
  const receive = (type, text) => act(async () =>
    socket.onmessage({ data: JSON.stringify({ type, text }) })
  );
  const showHints = (value) => act(() => useCubeStore.getState().updateSettings({ showHints: value }));
  showHints(true);
  await receive("text_response", "Keep practicing");
  await receive("hint_response", "Check the white edge");
  await screen.findByText("Hint surfaced");
  showHints(false);
  await waitFor(() => expect(screen.queryAllByText(/white edge/)).toHaveLength(0));
  await receive("hint_response", "Now check the corner");
  expect(screen.queryAllByText(/check the corner/)).toHaveLength(0);
  expect(screen.queryByText("Hint surfaced")).toBeNull();
  expect(screen.getAllByText("Keep practicing").length).toBeGreaterThan(0);
  expect((await download()).transcript.map((row) => row.text)).toEqual([
    "Keep practicing", "[Hint] Check the white edge", "[Hint] Now check the corner"
  ]);
  showHints(true);
  await screen.findByText("Now check the corner");
  await screen.findByText("[Hint] Check the white edge");
});

it.each(["idle", "unsolved", "reset", "undo", "manual", "delayed", "automatic"])(
  "records time but only credits a manual solve (%s)",
  async (ending) => {
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    const { socket } = await connect();
    const initial = useCubeStore.getState().cubeState;
    const turn = (shiftKey = false) => fireEvent.keyDown(window, { key: "r", shiftKey });
    if (ending !== "idle") turn();
    const solved = ending === "manual" || ending === "delayed";
    const intermediate = useCubeStore.getState().cubeState;
    if (solved) turn(true);
    if (ending === "delayed" || ending === "automatic") {
      const receive = (data) => act(async () => socket.onmessage({ data: JSON.stringify(data) }));
      await receive({ type: "cube_state_update", cubeState: intermediate });
      await receive({ type: "cube_state_update", cubeState: initial });
      await receive({ type: "move_history_update", moveHistory: [
        { move: "R", source: "user" }, { move: "R'", source: solved ? "user" : "auto_solve" }
      ] });
    }
    if (ending === "reset") fireEvent.click(screen.getByRole("button", { name: /Reset cube/i }));
    if (ending === "undo") fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    clock.mockReturnValue(now + 15000);
    fireEvent.click(sessionButton("End live session"));
    await waitFor(() => expect(useCubeStore.getState().statistics.totalSessions).toBe(1));
    expect(useCubeStore.getState().statistics).toMatchObject({
      totalTimeSeconds: 15,
      averageTime: 15,
      solvedCubes: solved ? 1 : 0,
      bestTime: solved ? 15 : null
    });
  }
);

it("starts a new undo and redo history only on a challenge scramble", async () => {
  const { socket } = await connect();
  const send = vi.spyOn(socket, "send");
  const receive = (data) => act(async () => socket.onmessage({ data: JSON.stringify(data) }));
  const press = (key, ctrlKey = false) => fireEvent.keyDown(window, { key, ctrlKey });
  const state = () => useCubeStore.getState();
  press("r");
  const scrambled = applyMoveToState(state().cubeState, "L");
  press("u");
  press("z", true);
  expect(state().redoStack).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: /Challenge mode/i }));
  expect(send).toHaveBeenCalledWith(JSON.stringify({ type: "challenge_mode", enabled: true }));
  await receive({ type: "challenge_update", enabled: true });
  expect(state().moveHistory).toHaveLength(0);
  expect(state().redoStack).toHaveLength(0);
  send.mockClear();
  press("b"); // The baseline has not arrived yet.
  expect(send).not.toHaveBeenCalled();
  await receive({ type: "cube_state_update", cubeState: scrambled });
  send.mockClear();
  press("z", true);
  press("y", true);
  expect(send).not.toHaveBeenCalled();
  expect(state().cubeState).toEqual(scrambled);
  expect(state().redoStack).toHaveLength(0);
  press("f");
  await receive({ type: "cube_state_update", cubeState: state().cubeState });
  await receive({ type: "challenge_update", enabled: false });
  press("z", true);
  expect(state().cubeState).toEqual(scrambled);
  expect(state().moveHistory).toHaveLength(0);
});

it("skips a manual acknowledgment but plays real repeated tutor turns in order", async () => {
  const { socket } = await connect();
  const viewer = await screen.findByTestId("viewer");
  const receive = (data) => act(async () => socket.onmessage({ data: JSON.stringify(data) }));
  const tick = (ms) => act(() => vi.advanceTimersByTime(ms));
  vi.useFakeTimers();
  try {
    fireEvent.keyDown(window, { key: "r" });
    expect(viewer.dataset.turn).toBe("R");
    tick(50);
    await receive({ type: "move_instruction", move: "R", source: "user" });
    tick(950);
    expect(viewer.dataset.turn).toBe("");
    await receive({ type: "move_instruction", move: "U" });
    expect(viewer.dataset.turn).toBe("U");
    tick(420);
    expect(viewer.dataset.turn).toBe("");
    fireEvent.keyDown(window, { key: "f" });
    tick(50);
    await receive({ type: "move_instruction", move: "F", source: "user" });
    await receive({ type: "move_instruction", move: "F" });
    await receive({ type: "move_instruction", move: "B", autoSolve: true });
    tick(370);
    expect(viewer.dataset.turn).toBe("F");
    tick(420);
    expect(viewer.dataset.turn).toBe("B");
    tick(420);
    expect(viewer.dataset.turn).toBe("");
  } finally {
    vi.useRealTimers();
  }
});

it("restores the current position once when a replacement socket sends its fresh cube", async () => {
  const { socket, reconnect } = await connect();
  const state = useCubeStore.getState;
  const snapshot = (ws, cubeState) => act(async () => ws.onmessage({
    data: JSON.stringify({ type: "cube_state_update", cubeState })
  }));
  const solved = state().cubeState;
  await snapshot(socket, solved);
  fireEvent.keyDown(window, { key: "r" });
  const turned = applyMoveToState(solved, "R");
  await snapshot(socket, turned);
  const history = state().moveHistory;
  const next = await reconnect();
  const send = vi.spyOn(next, "send");
  await act(async () => next.onmessage({ data: JSON.stringify({ type: "status", status: "connected" }) }));
  fireEvent.keyDown(window, { key: "u" });
  expect(send).not.toHaveBeenCalled();
  expect(state().cubeState).toEqual(turned);
  await snapshot(next, solved);
  expect(state().cubeState).toEqual(turned);
  expect(state().moveHistory).toEqual(history);
  expect(send).toHaveBeenCalledWith(JSON.stringify({
    type: "cube_state_sync", cubeState: turned, reason: "reconnect", revision: 1
  }));
  await snapshot(next, turned);
  fireEvent.keyDown(window, { key: "u" });
  expect(send).toHaveBeenLastCalledWith(JSON.stringify({ type: "move_applied", move: "U", revision: 2 }));
  const moved = applyMoveToState(turned, "U");
  expect(state().cubeState).toEqual(moved);
  await snapshot(next, moved);
  const historyUpdate = (moveHistory, revision) => act(async () => next.onmessage({
    data: JSON.stringify({ type: "move_history_update", moveHistory, revision })
  }));
  await historyUpdate([{ move: "U", source: "user" }]);
  expect(screen.getAllByText("2 moves").length).toBeGreaterThan(0);
  expect(send).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button", { name: /Reset cube/i }));
  fireEvent.keyDown(window, { key: "f" });
  await historyUpdate([], 3);
  await historyUpdate([{ move: "F", source: "user" }], 4);
  const download = captureDownloads();
  expect((await download()).moveHistory.map((entry) => entry.move)).toEqual(["F"]);
  await historyUpdate([]);
  expect(screen.getAllByText("0 moves").length).toBeGreaterThan(0);
});

it("discards pending tutor animations and immediately accepts a new turn after Reset", async () => {
  const { socket } = await connect();
  const viewer = await screen.findByTestId("viewer");
  const reset = screen.getByRole("button", { name: /Reset cube/i });
  const instruct = (move) => act(async () => socket.onmessage({
    data: JSON.stringify({ type: "move_instruction", move })
  }));
  vi.useFakeTimers();
  try {
    fireEvent.keyDown(window, { key: "r" });
    await instruct("U");
    expect(viewer.dataset.turn).toBe("R");
    fireEvent.click(reset);
    expect(viewer.dataset.turn).toBe("");
    await act(async () => socket.onmessage({
      data: JSON.stringify({ type: "move_instruction", move: "L", revision: 1 })
    }));
    expect(viewer.dataset.turn).toBe("");
    await instruct("F");
    expect(viewer.dataset.turn).toBe("F");
    act(() => vi.advanceTimersByTime(420));
    expect(useCubeStore.getState()).toMatchObject({ activeMove: "", isAnimating: false });
    expect(viewer.dataset.turn).toBe("");
  } finally {
    vi.useRealTimers();
  }
});

it("records only one session when Space follows End during media cleanup", async () => {
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  stopCapture.mockReturnValueOnce(pending);
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  await connect();
  clock.mockReturnValue(now + 15000);
  const end = sessionButton("End live session");
  fireEvent.click(end);
  expect(end).toBeDisabled();
  fireEvent.keyDown(window, { key: " " });
  await act(async () => release());
  await waitFor(() => expect(useCubeStore.getState().sessionActive).toBe(false));
  expect(useCubeStore.getState().statistics).toMatchObject({ totalSessions: 1, totalTimeSeconds: 15 });
});

it("allows a retry without recording a session when media cleanup fails", async () => {
  stopCapture.mockRejectedValueOnce(new Error("Device unavailable"));
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  await connect();
  clock.mockReturnValue(now + 15000);
  const end = sessionButton("End live session");
  fireEvent.click(end);
  await screen.findAllByText(/Could not finish closing/);
  expect(end).toBeEnabled();
  expect(useCubeStore.getState().statistics.totalSessions).toBe(0);
  fireEvent.click(end);
  await waitFor(() => expect(useCubeStore.getState().sessionActive).toBe(false));
  expect(useCubeStore.getState().statistics.totalSessions).toBe(1);
});

it("exports the elapsed time even when the display timer has not run", async () => {
  let finish;
  stopCapture.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  await connect();
  const download = captureDownloads();
  clock.mockReturnValue(now + 59999);
  expect((await download()).durationSeconds).toBe(59);
  clock.mockReturnValue(now + 60000);
  expect((await download()).durationSeconds).toBe(60);
  fireEvent.click(sessionButton("End live session"));
  clock.mockReturnValue(now + 68000);
  expect((await download()).durationSeconds).toBe(60);
  await act(async () => finish());
  await waitFor(() => expect(useCubeStore.getState().statistics.totalTimeSeconds).toBe(60));
  clock.mockReturnValue(now + 73000);
  expect((await download()).durationSeconds).toBe(60);
});

it("keeps completed session moves separate from later practice and drills", async () => {
  const router = createMemoryRouter([
    { path: "/", element: <App routeView="home" /> },
    { path: "/part-1/live", element: <App routeView="live" /> }
  ], { initialEntries: ["/part-1/live"] });
  await connect({ router });
  const download = captureDownloads();
  fireEvent.keyDown(window, { key: "r" });
  const record = await download();
  expect(record.moveHistory.map((m) => m.move)).toEqual(["R"]);
  await act(async () => {
    fireEvent.click(sessionButton("End live session"));
  });
  expect(router.state.location.pathname).toBe("/");
  fireEvent.click(await screen.findByRole("button", { name: "F Front" }));
  expect(useCubeStore.getState().moveHistory.at(-1).move).toBe("F");
  await act(async () => router.navigate("/part-1/live"));
  expect((await download()).moveHistory).toEqual(record.moveHistory);
  await act(async () => router.navigate("/"));
  fireEvent.click(screen.getByRole("button", { name: "Start drill" }));
  await act(async () => router.navigate("/part-1/live"));
  expect((await download()).moveHistory).toEqual(record.moveHistory);
  fireEvent.click(sessionButton("Start session"));
  expect((await download()).moveHistory).toEqual([]);
});

it("does not turn a disconnected challenge shortcut into a successful session export", async () => {
  const { socket } = await connect();
  const download = captureDownloads();
  socket.close();
  fireEvent.keyDown(window, { key: "C", shiftKey: true });
  expect((await download()).challengeMode).toBe(false);
  expect(screen.queryByRole("button", { name: /Challenge mode enabled/i })).toBeNull();
});

it("waits for the challenge response and starts a replacement connection outside the race", async () => {
  const { socket, reconnect } = await connect();
  const download = captureDownloads();
  const send = vi.spyOn(socket, "send");
  const challenge = () => screen.getByRole("button", { name: /Challenge mode/i });
  fireEvent.click(challenge());
  fireEvent.keyDown(window, { key: "C", shiftKey: true });
  expect(send).toHaveBeenCalledTimes(1);
  expect((await download()).challengeMode).toBe(false);
  const receive = (data) => act(async () => socket.onmessage({ data: JSON.stringify(data) }));
  await receive({ type: "challenge_update", enabled: true, message: "Race started" });
  await receive({ type: "cube_state_update", cubeState: useCubeStore.getState().cubeState });
  expect((await download()).challengeMode).toBe(true);
  expect(challenge()).toHaveTextContent("Challenge mode enabled");
  const replacement = await reconnect();
  const nextSend = vi.spyOn(replacement, "send");
  await act(async () => replacement.onmessage({ data: JSON.stringify({
    type: "cube_state_update", cubeState: useCubeStore.getState().cubeState
  }) }));
  expect(screen.queryByText("Race started")).toBeNull();
  expect((await download()).challengeMode).toBe(false);
  fireEvent.click(challenge());
  expect(nextSend).toHaveBeenLastCalledWith(JSON.stringify({ type: "challenge_mode", enabled: true }));
});

it("allows another challenge request when the first one goes unanswered", async () => {
  const { socket } = await connect();
  const send = vi.spyOn(socket, "send");
  const challenge = screen.getByRole("button", { name: /Challenge mode/i });
  vi.useFakeTimers();
  try {
    fireEvent.click(challenge);
    expect(challenge).toBeDisabled();
    act(() => vi.advanceTimersByTime(10000));
    expect(challenge).toBeEnabled();
    fireEvent.click(challenge);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith(JSON.stringify({ type: "challenge_mode", enabled: true }));
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  ["Solve preview", { type: "solve_request" }],
  ["Auto solve", { type: "auto_solve" }],
  ["Challenge mode", { type: "challenge_mode", enabled: true }]
])(
  "waits for the restored board before %s", async (label, request) => {
    const { socket, reconnect } = await connect();
    const solved = useCubeStore.getState().cubeState;
    const turned = applyMoveToState(solved, "R");
    const snapshot = (ws, cubeState) => act(async () => ws.onmessage({
      data: JSON.stringify({ type: "cube_state_update", cubeState })
    }));
    await snapshot(socket, solved);
    fireEvent.keyDown(window, { key: "r" });
    await snapshot(socket, turned);
    const next = await reconnect();
    const send = vi.spyOn(next, "send");
    await act(async () => next.onmessage({ data: JSON.stringify({ type: "status", status: "connected" }) }));
    const click = () => fireEvent.click(screen.getByRole("button", { name: new RegExp(label, "i") }));
    click();
    if (label === "Challenge mode") fireEvent.keyDown(window, { key: "C", shiftKey: true });
    expect(send).not.toHaveBeenCalled();
    await snapshot(next, solved);
    await snapshot(next, turned);
    click();
    expect(send.mock.calls.map(([raw]) => JSON.parse(raw))).toEqual([
      { type: "cube_state_sync", cubeState: turned, reason: "reconnect", revision: 1 }, request
    ]);
  }
);

it("exports one tutor explanation per preview alongside the structured solution", async () => {
  const { socket } = await connect();
  const download = captureDownloads();
  const text = 'Solution found: U\' R\' (2 moves). Click "Auto Solve" to watch me solve it step by step!';
  const receive = (data) => act(async () => socket.onmessage({ data: JSON.stringify(data) }));
  await receive({ type: "solution_response", solution: ["U'", "R'"], length: 2 });
  await receive({ type: "text_response", text });
  await receive({ type: "solution_response", solution: [], length: 0 });
  await receive({ type: "text_response", text: "The cube is already solved! 🎉" });
  expect((await download()).transcript.map((entry) => entry.text)).toEqual([
    text, "The cube is already solved! 🎉"
  ]);
});

it("keeps later turns and their undo position when an earlier reply arrives late", async () => {
  const { socket } = await connect();
  const state = useCubeStore.getState;
  const receive = (data) => act(async () => socket.onmessage({ data: JSON.stringify(data) }));
  const solved = state().cubeState;
  await receive({ type: "cube_state_update", cubeState: solved });
  const sent = vi.spyOn(socket, "send");
  const turn = (key) => fireEvent.keyDown(window, { key });
  const r = applyMoveToState(solved, "R");
  const ru = applyMoveToState(r, "U");
  turn("r");
  turn("u");
  const first = JSON.parse(sent.mock.calls[0][0]);
  await receive({ type: "move_instruction", source: "user", move: "R" });
  await receive({ type: "cube_state_update", cubeState: r, revision: first.revision });
  await receive({ type: "move_history_update", moveHistory: [{ move: "R", source: "user" }], revision: first.revision });
  expect(state().cubeState).toEqual(ru);
  expect(screen.getAllByText("2 moves").length).toBeGreaterThan(0);
  turn("f");
  expect(state().cubeState).toEqual(applyMoveToState(ru, "F"));
  fireEvent.keyDown(window, { key: "z", ctrlKey: true });
  expect(state().cubeState).toEqual(ru);
});

it("brings a practice position into the first tutor connection without counting earlier turns", async () => {
  const state = useCubeStore.getState;
  const solved = state().cubeState;
  const { socket } = await connect({ practice: ["r", "u"] });
  const send = vi.spyOn(socket, "send");
  const position = applyMoveToState(applyMoveToState(solved, "R"), "U");
  expect(state().cubeState).toEqual(position);
  const snapshot = (cubeState) => act(async () => socket.onmessage({
    data: JSON.stringify({ type: "cube_state_update", cubeState })
  }));
  expect(screen.getByRole("button", { name: /Auto solve/i })).toBeDisabled();
  fireEvent.keyDown(window, { key: "f" });
  expect(send).not.toHaveBeenCalled();
  await snapshot(solved);
  expect(state().cubeState).toEqual(position);
  expect(JSON.parse(send.mock.calls[0][0])).toMatchObject({
    type: "cube_state_sync", cubeState: position
  });
  await snapshot(position);
  expect(send).toHaveBeenCalledTimes(1);
  const download = captureDownloads();
  expect((await download()).moveHistory).toEqual([]);
  fireEvent.keyDown(window, { key: "z", ctrlKey: true });
  expect(state().cubeState).toEqual(applyMoveToState(solved, "R"));
});

it("waits for the first board even if the socket reports connected first", async () => {
  const { socket } = await connect({ initialBoard: false });
  const send = vi.spyOn(socket, "send");
  const solved = useCubeStore.getState().cubeState;
  fireEvent.keyDown(window, { key: "r" });
  fireEvent.click(screen.getByRole("button", { name: /Auto solve/i }));
  expect(send).not.toHaveBeenCalled();
  await act(async () => socket.onmessage({
    data: JSON.stringify({ type: "cube_state_update", cubeState: solved })
  }));
  fireEvent.keyDown(window, { key: "u" });
  expect(useCubeStore.getState().cubeState).toEqual(applyMoveToState(solved, "U"));
  expect(send).toHaveBeenCalledTimes(1);
});

it("allows practice turns after ending before the first board arrives", async () => {
  const router = createMemoryRouter([
    { path: "/", element: <App routeView="home" /> },
    { path: "/part-1/live", element: <App routeView="live" /> }
  ], { initialEntries: ["/part-1/live"] });
  await connect({ router, initialBoard: false });
  await act(async () => fireEvent.click(sessionButton("End live session")));
  expect(router.state.location.pathname).toBe("/");
  expect(useCubeStore.getState().sessionActive).toBe(false);
  fireEvent.keyDown(window, { key: "f" });
  expect(useCubeStore.getState().moveHistory.map((entry) => entry.move)).toEqual(["F"]);
});

it("releases turns when media cleanup fails before the first board", async () => {
  await connect({ initialBoard: false });
  stopCapture.mockImplementationOnce(() => { throw new Error("Capture stopped"); });
  await act(async () => fireEvent.click(sessionButton("End live session")));
  expect(useCubeStore.getState().sessionActive).toBe(true);
  fireEvent.keyDown(window, { key: "u" });
  expect(useCubeStore.getState().moveHistory.map((entry) => entry.move)).toEqual(["U"]);
});

it.each(["demo_mode", "connected"])("keeps a draft until the tutor is listening (%s)", async (status) => {
  const { input, type, send, sent, socket } = await connect({ ready: false });
  const receive = (data) => act(async () => socket.onmessage({ data: JSON.stringify(data) }));
  type("Which face should I turn?");
  send();
  await receive({ type: "status", status });
  const suggestion = screen.getByRole("button", { name: SESSION_PROMPTS[0] });
  fireEvent.click(suggestion);
  fireEvent.submit(input.form);
  expect(sent).toEqual([]);
  expect(input).toHaveValue("Which face should I turn?");
  expect(suggestion).toBeDisabled();
  await receive({ type: "cube_state_update", cubeState: useCubeStore.getState().cubeState });
  expect(sent).toEqual([]);
  expect(suggestion).toBeEnabled();
  send();
  expect(sent).toEqual(["Which face should I turn?"]);
  expect(input).toHaveValue("");
});

it("keeps Solve preview disabled until the tutor session is ready", async () => {
  const { socket } = await connect({ ready: false });
  const preview = () => screen.getByRole("button", { name: /Solve preview/i });
  expect(preview().disabled).toBe(true);
  await act(async () => socket.onmessage({
    data: JSON.stringify({ type: "status", status: "connected" })
  }));
  await act(async () => socket.onmessage({
    data: JSON.stringify({ type: "cube_state_update", cubeState: useCubeStore.getState().cubeState })
  }));
  expect(preview().disabled).toBe(false);
});
