import { useLayoutEffect, useRef } from "react";

// Keep the last settled height while a new result is loading. The previous
// records are never rendered under the new filters or made actionable.
export default function StableResults({ pending, className = "", children }) {
  const region = useRef(null);
  const height = useRef(0);

  useLayoutEffect(() => {
    const node = region.current;
    if (pending) {
      node.style.minHeight = height.current ? `${height.current}px` : "";
      return;
    }
    node.style.minHeight = "";
    const measure = () => {
      if (node.getClientRects().length) height.current = node.getBoundingClientRect().height;
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [pending]);

  return <div ref={region} className={`stable-results ${className}`} aria-busy={pending || undefined}>
    {children}
  </div>;
}
