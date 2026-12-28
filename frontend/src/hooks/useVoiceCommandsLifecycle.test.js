import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useVoiceCommands } from "./useVoiceCommands";

describe("useVoiceCommands recognition lifecycle", () => {
  let recognition;
  const recognitionMock = window.SpeechRecognition;

  beforeEach(() => {
    vi.useFakeTimers();
    window.SpeechRecognition = class {
      constructor() {
        recognition = this;
      }

      start = vi.fn();
      stop = vi.fn(() => this.onend?.());
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    window.SpeechRecognition = recognitionMock;
  });

  it("does not restart a stopped recognizer when the session is disabled", () => {
    const { result, rerender } = renderHook(
      ({ enabled }) => useVoiceCommands({ enabled }),
      { initialProps: { enabled: true } }
    );
    expect(recognition.start).toHaveBeenCalledTimes(1);
    act(() => recognition.onstart());
    expect(result.current.isListening).toBe(true);

    rerender({ enabled: false });
    act(() => vi.advanceTimersByTime(100));

    expect(result.current.isListening).toBe(false);
    expect(recognition.stop).toHaveBeenCalledTimes(1);
    expect(recognition.start).toHaveBeenCalledTimes(1);
  });

  it("cancels a previously queued restart on unmount", () => {
    const { unmount } = renderHook(() => useVoiceCommands({}));
    act(() => recognition.onend());
    unmount();
    act(() => vi.advanceTimersByTime(100));

    expect(recognition.start).toHaveBeenCalledTimes(1);
  });

  it("can restart after a natural end while the session stays enabled", () => {
    renderHook(() => useVoiceCommands({}));
    act(() => recognition.onend());
    act(() => vi.advanceTimersByTime(100));

    expect(recognition.start).toHaveBeenCalledTimes(2);
  });

  it("keeps one recognizer across inline callbacks and dispatches to the current handler", () => {
    const first = vi.fn();
    const current = vi.fn();
    const { rerender, unmount } = renderHook(
      ({ send }) => useVoiceCommands({ onCommand: (command) => send(command) }),
      { initialProps: { send: first } }
    );
    const original = recognition;
    act(() => original.onstart());
    rerender({ send: current });
    expect(recognition).toBe(original);
    const speak = (transcript) => act(() => original.onresult({
      results: [Object.assign([{ transcript }], { isFinal: true })]
    }));
    speak("I need support");
    speak("The background is dark");
    speak("That looks bright");
    speak("Turn right twice");
    expect(first).not.toHaveBeenCalled();
    expect(current.mock.calls).toEqual([["R2"]]);
    expect(original.stop).not.toHaveBeenCalled();
    unmount();
    expect(original.stop).toHaveBeenCalledTimes(1);
  });
});
