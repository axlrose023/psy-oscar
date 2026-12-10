// Keep primary record navigation separate from nested actions and text selection.
const controls =
  'button, a, input, select, textarea, label, summary, [role="button"], [role="link"], [contenteditable="true"]';
export function recordActivation(record, open, label) {
  if (!open) return {};
  return {
    className: "record-clickable",
    tabIndex: 0,
    "aria-label": label,
    onClick: (event) => {
      if (
        event.defaultPrevented ||
        event.button > 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const control = event.target.closest?.(controls);
      if (control && event.currentTarget.contains(control)) return;
      if (window.getSelection?.()?.toString().trim()) return;
      open(record);
    },
    onKeyDown: (event) => {
      if (
        event.target !== event.currentTarget ||
        event.repeat ||
        !["Enter", " "].includes(event.key)
      )
        return;
      event.preventDefault();
      open(record);
    },
  };
}
