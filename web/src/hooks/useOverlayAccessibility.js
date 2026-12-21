import { useEffect, useState } from "react";

// Existing module forms share modal focus handling, including stacked dossier/forms.
export default function useOverlayAccessibility({ trackLayer = false } = {}) {
  const [activeLayer, setActiveLayer] = useState(null);
  useEffect(() => {
    let lastLayer = null;
    let top = null;
    const previous = new WeakMap();
    let nextId = 0;
    const selector =
      ".drawer:not(.dossier-full-page), .confirm-dialog, .confirm-card, .test-modal";
    const focusable = (dialog) =>
      [
        ...dialog.querySelectorAll(
          'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex="0"]',
        ),
      ].filter((el) => el.getClientRects().length && !el.closest("[hidden]"));
    const update = () => {
      const dialogs = [...document.querySelectorAll(selector)].filter(
        (el) => el.getClientRects().length,
      );
      const current = dialogs.at(-1) || null;
      const drawerOpen = [...document.querySelectorAll(".oscar-ready-drawer")].findLast(
        (drawer) => drawer.getClientRects().length,
      );
      const active = current?.matches(".confirm-dialog, .confirm-card, .test-modal")
        ? current : drawerOpen || current;
      if (trackLayer && active !== lastLayer) {
        lastLayer = active;
        setActiveLayer(active);
      }
      if (current === top) return;
      dialogs.forEach((dialog, index) => {
        // Confirmations are portalled to body, above the Mantine drawer (z-index 500).
        const base = drawerOpen && dialog.matches(".confirm-dialog") ? 510 : 100;
        const level = base + index * 4;
        dialog.style.zIndex = String(level + 1);
        const layer = dialog.parentElement?.closest(
          ".scrim, .confirm-layer, .confirm-overlay, .test-modal-backdrop",
        );
        if (layer) layer.style.zIndex = String(level);
        const scrim = dialog.previousElementSibling;
        if (scrim?.classList.contains("scrim"))
          scrim.style.zIndex = String(level);
        dialog.setAttribute(
          "aria-modal",
          dialog === current ? "true" : "false",
        );
      });
      if (top && !top.isConnected) {
        const trigger = previous.get(top);
        if (trigger?.isConnected) trigger.focus({ preventScroll: true });
      }
      top = current;
      if (!current) return;
      if (!previous.has(current)) previous.set(current, document.activeElement);
      current.setAttribute("role", "dialog");
      current.setAttribute("aria-modal", "true");
      if (!current.hasAttribute("aria-labelledby")) {
        const title = current.querySelector(
          ".drawer-title, .ef-head-title, h1, h2, h3",
        );
        if (title) {
          if (!title.id) title.id = `oscar-dialog-${++nextId}`;
          current.setAttribute("aria-labelledby", title.id);
        } else current.setAttribute("aria-label", "Форма");
      }
      if (!current.contains(document.activeElement))
        (
          current.querySelector("[autofocus], [data-dialog-initial-focus]") ||
          focusable(current)[0] ||
          current
        ).focus({ preventScroll: true });
    };
    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true, subtree: true });
    update();
    const keydown = (e) => {
      if (!top) return;
      if (e.defaultPrevented) return;
      // Mantine manages its own trap and Escape; do not let an underlying legacy drawer intercept it.
      if (e.target?.closest?.(".oscar-ready-drawer")) return;
      if (
        e.key === "Escape" &&
        (e.target?.closest?.(".datefield")?.querySelector(".datefield-pop") ||
          e.target?.closest?.('.ready-date-field[data-calendar-open="true"]') ||
          e.target?.closest?.(".ready-columns[open]") ||
          e.target?.closest?.(".picker")?.querySelector(".picker-list"))
      )
        return;
      if (e.key === "Escape") {
        const close = top.querySelector(".drawer-close, [data-dialog-cancel]");
        if (close && !close.disabled) {
          e.preventDefault();
          e.stopPropagation();
          close.click();
        }
      }
      if (e.key !== "Tab") return;
      const items = focusable(top);
      const first = items[0],
        last = items.at(-1);
      if (!first) {
        e.preventDefault();
        return;
      }
      if (
        e.shiftKey &&
        (document.activeElement === first ||
          !top.contains(document.activeElement))
      ) {
        e.preventDefault();
        last.focus();
      } else if (
        !e.shiftKey &&
        (document.activeElement === last ||
          !top.contains(document.activeElement))
      ) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", keydown, true);
    return () => {
      observer.disconnect();
      document.removeEventListener("keydown", keydown, true);
    };
  }, [trackLayer]);
  return activeLayer;
}
