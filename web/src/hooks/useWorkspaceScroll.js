import { useEffect } from "react";
import { accountKey } from "../lib/clinical-workflow.jsx";

// Remember positions in memory only; no respondent data is written to storage.
const positions = new Map();
export default function useWorkspaceScroll(ref, pathname, enabled) {
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (!enabled) {
      element.scrollTo?.(0, 0);
      return;
    }
    const key = accountKey(`scroll:${pathname}`);
    const top = positions.get(key) || 0;
    let restoring = top > 0;
    const remember = () => {
      if (restoring) return;
      positions.delete(key);
      positions.set(key, element.scrollTop);
      if (positions.size > 80) positions.delete(positions.keys().next().value);
    };
    const stop = () => {
      restoring = false;
      observer?.disconnect();
      element.style.overflowAnchor = "";
    };
    const restore = () => {
      element.scrollTo?.(0, top);
      // Lists that are still loading would grow above the restored place and push it away.
      if (element.scrollHeight - element.clientHeight >= top && !element.querySelector('.stable-results[aria-busy="true"]')) stop();
    };
    const observer =
      top && typeof MutationObserver !== "undefined"
        ? new MutationObserver(restore)
        : null;
    if (observer) element.style.overflowAnchor = "none";
    observer?.observe(element, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-busy"] });
    const timer = setTimeout(stop, 5000);
    element.addEventListener("scroll", remember, { passive: true });
    element.addEventListener("wheel", stop, { passive: true });
    element.addEventListener("touchstart", stop, { passive: true });
    element.addEventListener("pointerdown", stop, { passive: true });
    element.addEventListener("keydown", stop);
    restore();
    return () => {
      clearTimeout(timer);
      stop();
      element.removeEventListener("scroll", remember);
      element.removeEventListener("wheel", stop);
      element.removeEventListener("touchstart", stop);
      element.removeEventListener("pointerdown", stop);
      element.removeEventListener("keydown", stop);
    };
  }, [ref, pathname, enabled]);
}
