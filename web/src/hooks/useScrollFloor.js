import { useLayoutEffect } from "react";

// A record opened as a page uses the same body as the drawer, but there the page scrolls.
export function pageScroller(node) {
  const drawer = node.closest(".drawer-body");
  return drawer && /auto|scroll/.test(getComputedStyle(drawer).overflowY) ? drawer : node.closest(".content");
}

// While a filter or desk selector is visible, reserve only the part of the
// current viewport that would otherwise be lost to a browser scroll clamp.
// There is no historical maximum. Scrolling back releases the spare room.
export function useScrollFloor(region, { enabled = true, selector, marker, pending, setPast } = {}) {
  useLayoutEffect(() => {
    const node = region.current;
    const scroller = enabled && pageScroller(node);
    if (!scroller || typeof ResizeObserver === "undefined") return;
    let lastScroll;
    const measure = () => {
      // The region height minus what is still below the visible area.
      const below = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
      const visible = !selector || selector.current?.getBoundingClientRect().bottom > scroller.getBoundingClientRect().top;
      // At fractional layout sizes both integer edges can round outwards.
      // WebKit may also clamp a device pixel without a visible scrollTop change.
      // Allow one pixel per edge, never growing beyond the measured box.
      const height = visible && scroller.scrollTop > 0 ? node.getBoundingClientRect().height : 0;
      const exact = window.devicePixelRatio === 1 && Number.isInteger(height) && Number.isInteger(below);
      const next = Math.max(0, height - Math.max(0, below - (exact ? 0 : 2)));
      const current = Number.parseFloat(node.style.getPropertyValue("--scroll-floor")) || 0;
      // A resize caused by our own minimum can flip both rounded edges.
      // Ignore only that noise, never a real scroll or releasing the floor.
      const changed = lastScroll !== scroller.scrollTop || !next || !current || Math.abs(next - current) > 2;
      lastScroll = scroller.scrollTop;
      if (changed && next !== current) node.style.setProperty("--scroll-floor", `${next}px`);
      if (!marker) return;
      const last = marker.current ? marker.current.previousElementSibling : node.lastElementChild;
      // ResultBody is display: contents. Its own box is always empty, even
      // when the final section of the report is still in the viewport.
      const end = last?.matches(".result-body") ? last.lastElementChild : last;
      setPast(!pending && !!end && end.getBoundingClientRect().bottom < scroller.getBoundingClientRect().top + 40);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    observer.observe(scroller);
    // The held region keeps its own height, so watch its content for the end marker.
    if (marker) for (const child of node.children) observer.observe(child);
    scroller.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      scroller.removeEventListener("scroll", measure);
    };
  }, [region, enabled, selector, marker, setPast, pending]);
}
