import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import Tutorial from "./Tutorial";
import MultiplayerLobby from "./MultiplayerLobby";
import Statistics from "./Statistics";
import Settings from "./Settings";
import { useDialogFocus } from "../hooks/useDialogFocus";

it("focuses the dialog when no close button is available", () => {
  function Panel() {
    const ref = useDialogFocus();
    return (
      <div role="dialog" ref={ref} tabIndex={-1}>
        <button>Continue</button>
      </div>
    );
  }

  render(<Panel />);
  const dialog = screen.getByRole("dialog");
  expect(document.activeElement).toBe(dialog);
  fireEvent.keyDown(dialog, { key: "Tab" });
  expect(document.activeElement).toBe(screen.getByRole("button"));
});

describe.each([
  ["Tutorial", Tutorial, "Next"],
  ["Multiplayer", MultiplayerLobby, /^Sync/],
  ["Statistics", Statistics, "Reset local statistics"],
  ["Settings", Settings, "Done"]
])("%s keyboard focus", (name, Panel, lastControl) => {
  it("keeps the dialog surface focusable outside the Tab order for Escape", () => {
    const onClose = vi.fn();
    render(<Panel onClose={onClose} />);
    const dialog = screen.getByRole("dialog");
    expect(dialog.tabIndex).toBe(-1);
    dialog.focus();
    expect(document.activeElement).toBe(dialog);
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("wraps in both directions and restores the opener", () => {
    render(<button>Open {name}</button>);
    const opener = screen.getByRole("button");
    opener.focus();
    const onClose = vi.fn();
    const view = render(<Panel onClose={onClose} />);
    const dialog = screen.getByRole("dialog");
    const close = within(dialog).getByRole("button", { name: /close/i });
    expect(document.activeElement).toBe(close);
    const checkLoop = () => {
      close.focus();
      fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
      const last = within(dialog).getByRole("button", {
        name: lastControl
      });
      expect(document.activeElement).toBe(last);
      fireEvent.keyDown(last, { key: "Tab" });
      expect(document.activeElement).toBe(close);
    };
    checkLoop();
    if (name === "Settings") {
      fireEvent.click(within(dialog).getByText("Shortcuts"));
      checkLoop();
    }
    fireEvent.keyDown(close, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
    view.unmount();
    expect(document.activeElement).toBe(opener);
  });
});
