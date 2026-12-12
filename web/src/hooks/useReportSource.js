import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";

function focusReportSource(id) {
  const control = document.getElementById("report-source-" + id);
  const target = control || document.getElementById("report-rows-heading");
  const notice = document.getElementById("report-source-notice");
  if (notice) notice.textContent = control ? "" : "Запис більше недоступний у цьому звіті.";
  target?.scrollIntoView?.({ block: "nearest" });
  target?.focus({ preventScroll: true });
}

// Restore the source control when its report rows finish loading.
export default function useReportSource(ready) {
  const { pathname, search, state } = useLocation();
  const url = pathname + search;
  const source = state?.reportSource;
  const restored = useRef(null);
  useEffect(() => {
    if (!ready || source?.url !== url || source === restored.current) return;
    const frame = requestAnimationFrame(() => {
      focusReportSource(source.id);
      restored.current = source;
    });
    return () => cancelAnimationFrame(frame);
  }, [ready, source, url]);
  return (id) => ({ ...state, reportSource: { url, id } });
}
