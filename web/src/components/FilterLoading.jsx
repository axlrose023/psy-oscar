import { useEffect, useState } from "react";

// Only a static empty state may bridge a fast refresh. Never put records, actions
// or errors from the previous filter here. Announce the wait immediately to AT.
export default function FilterLoading({ children, empty, typing = false, announce = true, inline = false }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    // The delay used to coalesce keystrokes is not server latency.
    if (typing) return;
    const timer = setTimeout(() => setSlow(true), 180);
    return () => clearTimeout(timer);
  }, [typing]);

  // The report announces its progress once, above all of its subsections.
  if (inline) return <span aria-hidden="true" hidden={!slow}>{children}</span>;
  return (
    <div className="filter-wait" aria-hidden={announce ? undefined : true}>
      {empty && !slow && <div className="filter-wait-empty" aria-hidden="true" inert>{empty}</div>}
      <div className={slow ? "filter-wait-status" : "sr-only"} role={announce ? "status" : undefined}>{children}</div>
    </div>
  );
}
