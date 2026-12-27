import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import Statistics from "./Statistics";
import Settings from "./Settings";

describe.each([
  ["Statistics", Statistics],
  ["Settings", Settings]
])("%s keyboard focus", (name, Panel) => {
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
        name: name === "Statistics" ? "Reset local statistics" : "Done"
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
