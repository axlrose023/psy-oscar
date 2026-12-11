import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";

// Restore the source control when its report rows finish loading.
export default function useReportSource(ready) {
  const { pathname, search, state } = useLocation();
  const url = pathname + search;
  const pending = useRef(
    state?.reportSource?.url === url ? state.reportSource.id : null,
  );
  useEffect(() => {
    if (!ready || !pending.current) return;
    document.getElementById("report-source-" + pending.current)?.focus();
    pending.current = null;
  }, [ready]);
  return (id) => ({ ...state, reportSource: { url, id } });
}
