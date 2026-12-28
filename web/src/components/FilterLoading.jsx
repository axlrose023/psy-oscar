import { useEffect, useState } from "react";

// Empty placeholders are static. StableResults owns the separate inert preview
// of a non-empty list. Announce either kind of wait immediately to AT.
export default function FilterLoading({ children, empty, typing = false, announce = true, inline = false, preview = false }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    // The delay used to coalesce keystrokes is not server latency.
    if (typing) return;
    const timer = setTimeout(() => setSlow(true), 180);
    return () => clearTimeout(timer);
  }, [typing]);

  if (preview) return <div className={slow ? "results-updating" : "sr-only"} role="status">{children}</div>;

  // The report announces its progress once, above all of its subsections.
  if (inline) return <span aria-hidden="true" hidden={!slow}>{children}</span>;
  return (
    <div className="filter-wait" aria-hidden={announce ? undefined : true}>
      {empty && !slow && <div className="filter-wait-empty" aria-hidden="true" inert>{empty}</div>}
      <div className={slow ? "filter-wait-status" : "sr-only"} role={announce ? "status" : undefined}>{children}</div>
    </div>
  );
}
