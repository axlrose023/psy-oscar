import { pageScroller, useScrollFloor } from "../hooks/useScrollFloor.js";
import { Component, useEffect, useLayoutEffect, useRef, useState } from "react";
import FilterLoading from "./FilterLoading.jsx";
import { focusElsewhere } from "../lib/focus.js";

const controls = "a, button, input, select, textarea, summary, label";

// React removes the old rows before it updates aria-busy on their parent. The browser may
// lay out the short page in between and clamp the scroll, so mark the region first.
class ReadingPosition extends Component {
  getSnapshotBeforeUpdate(previous) {
    const { pending, region, holdsScroll } = this.props;
    if (!previous.pending && pending) region.current?.setAttribute("aria-busy", "true");
    if (previous.pending && !pending && holdsScroll) return readingPosition(region.current);
    return null;
  }
  componentDidUpdate(_, __, position) {
    if (!position) return;
    const { scroller, anchor, edge, y, readingKey } = position;
    const keep = readingKey !== undefined && anchor?.isConnected && anchor.dataset.readingKey === readingKey;
    if (!keep) this.props.region.current.style.removeProperty("--scroll-floor");
    if (!anchor?.isConnected || (readingKey !== undefined && !keep)) return;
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
  // Keep the heading the reader can see now. A different report section
  // may reuse that DOM node, so check its identity again after the commit.
  const heading = node.querySelector("[data-reading-key]");
  if (heading) {
    const rect = heading.getBoundingClientRect();
    if (rect.top >= top && rect.bottom <= bottom)
      return { scroller, anchor: heading, edge: "top", y: rect.top, readingKey: heading.dataset.readingKey };
  }
  const y = section ? section.getBoundingClientRect().top : box.bottom;
  if (section ? y < bottom : y <= (top + bottom) / 2)
    return { scroller, anchor: section || node, edge: section ? "top" : "bottom", y };
  return { scroller };
}

function ResultSummary({ text, pending }) {
  if (text === undefined) return null;
  return <div role="status" className="result-summary">
    <span aria-hidden={pending || undefined}>{text}</span>
    {pending && !text && "Завантаження…"}
  </div>;
}

// Only opt-in lists keep their last successful render. Changing the scope
// remounts the preview, even if a new request is already pending.
// Never feed old data back into the page's navigation or action logic.
class ResultContent extends Component {
  state = { rows: null };

  static getDerivedStateFromProps({ pending, children, summary }) {
    return pending ? null : { rows: children, summary };
  }

  render() {
    const { rows } = this.state;
    const { pending, summary, children } = this.props;
    const waiting = !!pending;
    return <>
      <ResultSummary text={rows ? this.state.summary : summary} pending={waiting} />
      {rows ? <ResultBody locked={waiting}>{rows}</ResultBody> : children}
      {rows && waiting && <FilterLoading preview quiet={this.props.empty} typing={this.props.typing}>Оновлення · показано попередні дані</FilterLoading>}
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
// With a label, the buttons marked data-results-nav (pages, retry) lead to the start of
// the new results, unless the reader has moved on to another control. The attribute may name
// the id of a closer heading when one region holds several lists.
// An empty array is a settled list too. Never substitute a new loading
// subtree for it. Missing data or a changed scope has no reusable preview.
export default function StableResults({ pending, keepRows, previewItems, scope, typing, summary, className = "", label, holdScroll = false, pastEnd, children }) {
  const region = useRef(null);
  useResultNavigation(region, label, pending);
  const marker = useRef(null);
  const [past, setPast] = useState(false);
  const showsEnd = !!pastEnd;
  const holdsScroll = showsEnd || holdScroll;

  useLayoutEffect(() => {
    const node = region.current;
    if (pending) return;
    const measure = () => {
      if (node.getClientRects().length) node.style.setProperty("--settled-height", node.getBoundingClientRect().height + "px");
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(node);
    return () => observer?.disconnect();
  }, [pending]);

  useScrollFloor(region, { enabled: holdsScroll, marker: showsEnd ? marker : null, pending, setPast });

  return <div ref={region} className={`stable-results ${holdScroll ? "holds-scroll " : ""}${className}`} aria-busy={pending || undefined}
    {...(label ? { role: "group", "aria-label": label, tabIndex: -1 } : {})}>
    <ReadingPosition region={region} pending={!!pending} holdsScroll={holdsScroll} />
    {keepRows || Array.isArray(previewItems)
      ? <ResultContent key={scope} empty={previewItems?.length === 0} pending={pending} typing={typing} summary={summary}>{children}</ResultContent>
      : <><ResultSummary text={summary} pending={pending} />{children}</>}
    {past && pastEnd && <p ref={marker} className="results-past-end">{pastEnd}</p>}
  </div>;
}

function useResultNavigation(region, label, pending) {
  const turnedBy = useRef(null);
  const wasPending = useRef(pending);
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
  }, [label, region]);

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
  }, [pending, region]);
}
