import { useLayoutEffect, useRef, useState } from "react";

// Keep the last settled height while a new result is loading. The previous
// records are never rendered under the new filters or made actionable.
// CSS applies the height together with aria-busy: setting it in an effect would let
// another component's layout read see a short page first and clamp its scroll.
// With pastEnd the region also never ends above the visible area: a shorter result
// keeps the scroll position, and pastEnd shows there until the reader scrolls back.
export default function StableResults({ pending, className = "", pastEnd, children }) {
  const region = useRef(null);
  const marker = useRef(null);
  const [past, setPast] = useState(false);
  const holdsScroll = !!pastEnd;

  useLayoutEffect(() => {
    if (pending) return;
    const node = region.current;
    const measure = () => {
      if (node.getClientRects().length) {
        node.style.setProperty("--settled-height", `${node.getBoundingClientRect().height}px`);
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [pending]);

  useLayoutEffect(() => {
    const node = region.current;
    const scroller = holdsScroll && node.closest(".content");
    if (!scroller || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      // The region height minus what is still below the visible area.
      const below = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
      const floor = scroller.scrollTop > 0 ? node.getBoundingClientRect().height - below : 0;
      node.style.setProperty("--scroll-floor", `${Math.max(0, floor)}px`);
      const last = marker.current ? marker.current.previousElementSibling : node.lastElementChild;
      setPast(!!last && last.getBoundingClientRect().bottom < scroller.getBoundingClientRect().top + 40);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    observer.observe(scroller);
    // The held region keeps its own height, so watch its content for the end marker.
    for (const child of node.children) observer.observe(child);
    scroller.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      scroller.removeEventListener("scroll", measure);
    };
  }, [holdsScroll, pending]);

  return <div ref={region} className={`stable-results ${className}`} aria-busy={pending || undefined}>
    {children}
    {past && pastEnd && <p ref={marker} className="results-past-end">{pastEnd}</p>}
  </div>;
}
