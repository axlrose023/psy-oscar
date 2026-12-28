import { Component, useEffect, useLayoutEffect, useRef, useState } from "react";
import FilterLoading from "./FilterLoading.jsx";
import { focusElsewhere } from "../lib/focus.js";

const controls = "a, button, input, select, textarea, summary, label";

// React removes the old rows before it updates aria-busy on their parent. The browser may
// lay out the short page in between and clamp the scroll, so mark the region first.
class ReserveBeforeUpdate extends Component {
  getSnapshotBeforeUpdate(previous) {
    const { pending, region, holdsScroll } = this.props;
    if (!previous.pending && pending) region.current?.setAttribute("aria-busy", "true");
    if (previous.pending && !pending && holdsScroll) return readingPosition(region.current);
    return null;
  }
  componentDidUpdate(_, __, position) {
    if (!position) return;
    // The reader left the filters. Keeping the old height here could leave a
    // whole screen of empty space, even with the new result above it.
    this.props.waitingHeight.current = 0;
    this.props.region.current.style.removeProperty("--scroll-floor");
    const { scroller, anchor, edge, y } = position;
    if (!anchor?.isConnected) return;
    // Measure the remaining displacement *after* layout. Some engines have
    // already anchored the scroll or clamped it to the new end of the page.
    const delta = anchor.getBoundingClientRect()[edge] - y;
    if (delta) scroller.scrollTop += delta;
  }
  render() { return null; }
}

function scrollParent(node) {
  let parent = node.parentElement;
  while (parent && !/auto|scroll/.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement;
  return parent;
}

// A record opened as a page uses the same body as the drawer, but there the page scrolls.
function pageScroller(node) {
  const drawer = node.closest(".drawer-body");
  return drawer && /auto|scroll/.test(getComputedStyle(drawer).overflowY) ? drawer : node.closest(".content");
}

// Sample at commit, not at request time: the reader may have scrolled or
// tabbed into a later section while the previous rows were inert.
function readingPosition(node) {
  const scroller = pageScroller(node);
  if (!scroller || scroller.style.overflowAnchor === "none") return null;
  const { top, bottom } = scroller.getBoundingClientRect();
  const box = node.getBoundingClientRect();
  const focused = document.activeElement;
  const section = node.querySelector("[data-results-anchor]");
  if (scroller.contains(focused) && (section?.contains(focused) ||
      (!node.contains(focused) && (node.compareDocumentPosition(focused) & Node.DOCUMENT_POSITION_FOLLOWING)))) {
    const rect = focused.getBoundingClientRect();
    if (rect.top < bottom && rect.bottom > top) return { scroller, anchor: focused, edge: "top", y: rect.top };
  }
  if (box.top >= top) return null;
  // When the next section occupies most of the viewport, preserve its
  // position. Some results (reports) include that section inside the region.
  const y = section ? section.getBoundingClientRect().top : box.bottom;
  if (y <= (top + bottom) / 2) return { scroller, anchor: section || node, edge: section ? "top" : "bottom", y };
  return { scroller };
}

// The new rows are in place at once; only the room left by a shorter result closes gradually, so
// that the section below can be followed by eye. A longer result is never held back.
function closeGap(node, from) {
  const to = node.getBoundingClientRect().height;
  if (from <= to || !node.animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
  return node.animate({ minHeight: [`${from}px`, `${to}px`] }, { duration: 200, easing: "ease-out" });
}

// Only opt-in lists keep their last successful render. A different person or
// permission scope, an empty response or an error discards it immediately.
// Never feed old data back into the page's navigation or action logic.
class ResultContent extends Component {
  state = { rows: null };

  static getDerivedStateFromProps({ pending, children }) {
    return pending ? null : { rows: children };
  }

  render() {
    const { rows } = this.state;
    if (!rows) return this.props.children;
    const waiting = !!this.props.pending;
    return <>
      <ResultBody locked={waiting}>{rows}</ResultBody>
      {waiting && <FilterLoading preview typing={this.props.typing}>Оновлення · показано попередні дані</FilterLoading>}
    </>;
  }
}

// Reports also use this wrapper when nested forms must receive fresh props
// during a refresh, without letting old rows or files be used.
export function ResultBody({ locked, children }) {
  const block = locked ? blockAction : undefined;
  return <div className="result-body" inert={locked} aria-hidden={locked || undefined}
    onClickCapture={block} onKeyDownCapture={block} onDropCapture={block} onSubmitCapture={block}>
    {children}
  </div>;
}

// Native inert handles pointer and keyboard input. Also stop synthetic actions.
function blockAction(event) {
  event.preventDefault();
  event.stopPropagation();
}

// Keep the last settled height while a new result is loading.
// CSS applies the height together with aria-busy: setting it in an effect would let
// another component's layout read see a short page first and clamp its scroll.
// With holdScroll the region also never ends above the visible area, so a shorter result
// keeps the filters in place; the spare room goes as the reader scrolls back.
// pastEnd does the same and shows its note there meanwhile.
// With reserve the region stays as tall as its tallest result so far, for lists that have another
// section below: it moves once, when a longer list appears, and not at every switch. In one column
// CSS keeps no such room, and there that section follows a shorter result smoothly.
// With a label, the buttons marked data-results-nav (pages, retry) lead to the start of
// the new results, unless the reader has moved on to another control. The attribute may name
// the id of a closer heading when one region holds several lists.
export default function StableResults({ pending, keepRows, scope, typing, className = "", label, holdScroll = false, reserve = false, pastEnd, children }) {
  const region = useRef(null);
  const turnedBy = useRef(null);
  const wasPending = useRef(pending);
  const marker = useRef(null);
  const tallest = useRef({ width: 0, height: 0 });
  const waitingHeight = useRef(0);
  const [past, setPast] = useState(false);
  const showsEnd = !!pastEnd;
  const holdsScroll = showsEnd || holdScroll;

  useLayoutEffect(() => {
    const node = region.current;
    if (pending) {
      waitingHeight.current = node.getBoundingClientRect().height;
      return;
    }
    const measure = () => {
      if (!node.getClientRects().length) return;
      const box = node.getBoundingClientRect();
      node.style.setProperty("--settled-height", `${box.height}px`);
      if (!reserve) return;
      // The box itself may be stretched by a held scroll, so measure what is inside.
      const height = Math.max(0, ...Array.from(node.querySelectorAll(":scope > *, :scope > .result-body > *"), (child) =>
        child.getBoundingClientRect().bottom + (Number.parseFloat(getComputedStyle(child).marginBottom) || 0) - box.top));
      const known = tallest.current;
      tallest.current = { width: box.width, height: known.width === box.width ? Math.max(known.height, height) : height };
      node.style.setProperty("--reserved-height", `${tallest.current.height}px`);
    };
    measure();
    const closing = reserve ? closeGap(node, waitingHeight.current) : null;
    waitingHeight.current = 0;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(node);
    return () => {
      closing?.cancel();
      observer?.disconnect();
    };
  }, [pending, reserve]);

  useLayoutEffect(() => {
    const node = region.current;
    const scroller = holdsScroll && pageScroller(node);
    if (!scroller || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      // The region height minus what is still below the visible area.
      const below = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
      const floor = scroller.scrollTop > 0 ? node.getBoundingClientRect().height - below : 0;
      node.style.setProperty("--scroll-floor", `${Math.max(0, floor)}px`);
      if (!showsEnd) return;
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
    for (const child of node.children) observer.observe(child);
    scroller.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      scroller.removeEventListener("scroll", measure);
    };
  }, [holdsScroll, showsEnd, pending]);

  useEffect(() => {
    if (!label) return;
    const remember = (event) => {
      const control = event.target.closest?.(controls);
      if (!control) return;
      turnedBy.current = control.hasAttribute("data-results-nav") &&
        control.closest(".stable-results") === region.current ? control : null;
    };
    const forget = () => { turnedBy.current = null; };
    document.addEventListener("click", remember, true);
    window.addEventListener("popstate", forget);
    return () => {
      document.removeEventListener("click", remember, true);
      window.removeEventListener("popstate", forget);
    };
  }, [label]);

  useLayoutEffect(() => {
    const settled = wasPending.current && !pending;
    wasPending.current = pending;
    const control = turnedBy.current;
    if (!control) return;
    const node = region.current;
    if (pending) {
      // The pager becomes inert or unmounts. Keep a keyboard stop in the
      // document, without scrolling until the new rows are available.
      if (!focusElsewhere(node, control)) node.focus({ preventScroll: true });
      const scroller = scrollParent(node);
      const top = scroller?.scrollTop;
      const moved = () => {
        if (scroller.scrollTop !== top) turnedBy.current = null;
      };
      scroller?.addEventListener("scroll", moved, { passive: true });
      return () => scroller?.removeEventListener("scroll", moved);
    }
    if (!settled) return;
    turnedBy.current = null;
    if (focusElsewhere(node, control)) return;
    const heading = control.getAttribute("data-results-nav");
    const start = node.querySelector(`[id="${heading}"]`) || node;
    start.focus({ preventScroll: true });
    const scroller = scrollParent(node);
    const margin = Number.parseFloat(getComputedStyle(start).scrollMarginTop) || 0;
    if (scroller && start.getBoundingClientRect().top < scroller.getBoundingClientRect().top + margin) {
      start.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }, [pending]);

  return <div ref={region} className={`stable-results ${holdScroll ? "holds-scroll " : ""}${className}`} aria-busy={pending || undefined}
    {...(label ? { role: "group", "aria-label": label, tabIndex: -1 } : {})}>
    <ReserveBeforeUpdate region={region} pending={!!pending} holdsScroll={holdsScroll} waitingHeight={waitingHeight} />
    {keepRows
      ? <ResultContent key={scope} pending={pending} typing={typing}>{children}</ResultContent>
      : children}
    {past && pastEnd && <p ref={marker} className="results-past-end">{pastEnd}</p>}
  </div>;
}
