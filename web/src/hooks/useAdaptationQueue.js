import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { adaptation } from "../api/index.js";
import { readErrorMessage } from "../lib/request-errors.js";
import useListView, { useReadKey } from "./useListView.js";

export default function useAdaptationQueue({ initiallyOpen = false, desk = false, active = true }) {
  const location = useLocation(), previous = location.state?.adaptationQueue;
  const [open, setOpen] = useState(initiallyOpen || !!previous),
    [local, setLocal] = useState({ view: previous?.view || "all", offset: previous?.offset || 0 }),
    [retry, setRetry] = useState(0),
    [response, setResponse] = useState(null);
  const [filter, update] = useListView("adapt", { view: "", page: 1 });
  const saved = desk && ["all", "due", "future", "provisional", "overdue"].includes(filter.view);
  const view = saved ? filter.view : local.view;
  const offset = saved ? (filter.page - 1) * 20 : local.offset;
  function select(next, start) {
    if (desk) update({ view: next, page: start / 20 + 1 });
    else setLocal({ view: next, offset: start });
  }
  // Only read the aggregate before opening the panel. Reuse the aggregate
  // returned with the rows when leaving, never its rows on re-entry.
  const summary = desk && (!active || !open);
  const key = useReadKey(`${summary}:${open}:${view}:${offset}:${retry}`);
  const current = response?.key === key ? response : null;
  const haveTotal = summary && response?.data?.overdue_total != null;
  useEffect(() => {
    if ((!open && !desk) || haveTotal) return;
    let live = true;
    const request = desk
      ? adaptation.queue(view, offset, summary ? "only" : "include")
      : adaptation.queue(view, offset);
    request
      .then((v) => {
        if (live) setResponse({ key, data: v });
      })
      .catch((e) => {
        if (live) setResponse({ key, error: readErrorMessage(e) });
      });
    return () => {
      live = false;
    };
  }, [open, view, offset, key, desk, summary, haveTotal]);
  return {
    desk, open, setOpen, view, offset, select, response,
    data: summary ? undefined : current?.data, error: current?.error,
    pending: !current && !haveTotal,
    retry: () => setRetry((value) => value + 1),
  };
}
