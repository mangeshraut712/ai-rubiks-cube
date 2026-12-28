import { useLayoutEffect, useRef } from "react";

export function useDialogFocus(active = true) {
  const ref = useRef(null);

  useLayoutEffect(() => {
    if (!active) return;
    const dialog = ref.current;
    const opener = document.activeElement;
    const close = dialog.querySelector(".modal-close");
    (close ?? dialog).focus();

    function containTab(event) {
      if (event.key !== "Tab" || event.defaultPrevented) return;
      // Settings replaces its controls when the selected tab changes.
      const controls = Array.from(
        dialog.querySelectorAll("button, input, select, textarea, a[href]")
      ).filter((el) => !el.disabled && el.tabIndex >= 0 && !el.closest("[hidden], [inert]"));
      const index = controls.indexOf(document.activeElement);
      if (index === -1 || index === (event.shiftKey ? 0 : controls.length - 1)) {
        event.preventDefault();
        (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
      }
    }

    document.addEventListener("keydown", containTab);
    return () => {
      document.removeEventListener("keydown", containTab);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [active]);

  return ref;
}
