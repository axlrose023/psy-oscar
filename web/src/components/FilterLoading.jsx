import { useEffect, useState } from "react";

// Announce the read immediately. A refresh never replaces the list with a loader.
export default function FilterLoading({ children, quiet = false, typing = false, announce = true, inline = false, preview = false }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    // The delay used to coalesce keystrokes is not server latency.
    if (typing) return;
    const timer = setTimeout(() => setSlow(true), 300);
    return () => clearTimeout(timer);
  }, [typing]);

  if (preview) return <div className={!slow ? "sr-only" : quiet ? "results-progress" : "results-updating"} role="status">
    {quiet ? <span className="sr-only">{children}</span> : children}
  </div>;

  // The report announces its progress once, above all of its subsections.
  if (inline) return <span aria-hidden="true" hidden={!slow}>{children}</span>;
  return (
    <div className="filter-wait" aria-hidden={announce ? undefined : true}>
      <div className={slow ? "filter-wait-status" : "sr-only"} role={announce ? "status" : undefined}>{children}</div>
    </div>
  );
}
