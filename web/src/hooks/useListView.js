import { useLocation, useSearchParams } from "react-router-dom";
import { startTransition, useEffect, useMemo, useOptimistic, useState } from "react";

// A → B → A starts a new read even though the parameters match the first A.
// Compare this token by identity, keeping the last response for preview only.
export function useReadKey(params, revision = 0) {
  return useMemo(() => ({ params, revision }), [params, revision]);
}

// URL is the source of truth, including Back and opening/closing a dossier.
export default function useListView(prefix, defaults) {
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  const field = (key) => (prefix ? `${prefix}_${key}` : key);
  const view = Object.fromEntries(
    Object.entries(defaults).map(([key, fallback]) => {
      const raw = params.get(field(key));
      const value =
        raw === null
          ? fallback
          : typeof fallback === "boolean"
            ? raw === "1"
            : typeof fallback === "number"
              ? Math.max(1, Number.parseInt(raw, 10) || fallback)
              : raw;
      return [key, value];
    }),
  );
  const [visible, show] = useOptimistic(view, (current, changes) => ({ ...current, ...changes }));
  function update(patch, nextState = state) {
    const changes = typeof patch === "function" ? patch(view) : patch;
    const navigate = () => setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        for (const [key, value] of Object.entries(changes)) {
          if (value === defaults[key] || value === "" || value == null)
            next.delete(field(key));
          else
            next.set(
              field(key),
              typeof value === "boolean" ? (value ? "1" : "0") : String(value),
            );
        }
        return next;
      },
      { replace: true, preventScrollReset: true, state: nextState },
    );
    // A controlled checkbox otherwise reverts for a frame while the router
    // commits the URL, leaving the old results interactive during that frame.
    if (Object.values(changes).some((value) => typeof value === "boolean")) {
      startTransition(() => {
        show(changes);
        navigate();
      });
    } else navigate();
  }
  return [visible, update];
}
export function useDebouncedSearch(value, delay = 300) {
  const [query, setQuery] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return query;
}

export function useLastAvailablePage(page, total, size, setView) {
  useEffect(() => {
    if (total == null) return;
    const last = Math.max(1, Math.ceil(total / size));
    if (page > last) setView({ page: last });
  }, [page, total, size, setView]);
}
