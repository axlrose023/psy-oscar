import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";

// A removed or disabled control leaves the focus on the page around the node. Anything else
// means that the reader has already moved on.
export function focusElsewhere(node, control) {
  const active = document.activeElement;
  return !!active && active !== control && !active.contains(node);
}

// Kept in memory only. Browser Back returns to the same history entry, so its key finds the
// row that was opened from it.
const opened = new Map();
export function useOpenedRow() {
  const { key, pathname } = useLocation();
  const entry = pathname + ":" + key;
  const [returned] = useState(() => ({ entry, row: opened.get(entry) }));
  const remember = useCallback((row) => {
    opened.delete(entry);
    opened.set(entry, row);
    if (opened.size > 80) opened.delete(opened.keys().next().value);
  }, [entry]);
  // A filter or a closed drawer makes a new entry, and its own state takes over.
  return [returned.entry === entry ? returned.row : undefined, remember];
}

// A retry button disappears together with its message. Lead the focus to what has replaced it.
export function useRetryFocus(settled, find) {
  const asked = useRef(false);
  useEffect(() => {
    if (!asked.current || !settled) return;
    asked.current = false;
    const node = find();
    if (node && !focusElsewhere(node)) node.focus({ preventScroll: true });
  });
  return useCallback(() => { asked.current = true; }, []);
}
