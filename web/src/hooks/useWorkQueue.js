import { useEffect, useState } from "react";
import { workflow } from "../api/index.js";
import { readErrorMessage } from "../lib/request-errors.js";
import useListView, { useLastAvailablePage, useReadKey } from "./useListView.js";

export const views = [
  ["pending", "Очікують висновку"],
  ["in_progress", "Продовжити"],
  ["assigned", "Призначені"],
  ["reviewed", "Оцінені"],
];

// The overview and the active list always refer to the same response.
export default function useWorkQueue({ respondentId, compact = false, desk = false } = {}) {
  const [filters, setFilters] = useListView("queue", { view: "pending", page: 1 }, (next) => {
    // Legacy links identify this panel only by its non-default filters.
    if (desk && !next.has("desk") && (next.has("queue_view") || next.has("queue_page")))
      next.set("desk", "tests");
  });
  const { page } = filters;
  const view = views.some(([id]) => id === filters.view) ? filters.view : "pending";
  const [response, setResponse] = useState(null), [retry, setRetry] = useState(0);
  const requestKey = useReadKey(JSON.stringify([view, page, respondentId, compact, retry]));
  const current = response?.key === requestKey ? response : null;
  const data = current?.data;
  const counts = response?.respondentId === respondentId ? response?.data?.counts : null;
  const error = current?.error;
  useEffect(() => {
    const controller = new AbortController();
    workflow
      .queue({
        view,
        page,
        page_size: compact ? 5 : 10,
        respondent_id: respondentId,
      }, controller.signal)
      .then((d) => {
        if (!controller.signal.aborted) setResponse({ key: requestKey, respondentId, view, data: d });
      })
      .catch((e) => {
        if (!controller.signal.aborted) setResponse({ key: requestKey, respondentId, error: readErrorMessage(e) });
      });
    return () => controller.abort();
  }, [view, page, respondentId, compact, requestKey]);
  useLastAvailablePage(page, data?.total, compact ? 5 : 10, setFilters);
  return {
    respondentId, compact, page, view, setFilters, data, counts, error,
    pending: !current,
    previous: response?.respondentId === respondentId ? response : null,
    retry: () => setRetry((n) => n + 1),
  };
}
