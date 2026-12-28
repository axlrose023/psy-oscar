import { UNSAFE_DataRouterContext, useLocation, useNavigate } from "react-router-dom";
import { startTransition, useCallback, useContext, useEffect, useMemo, useOptimistic, useState } from "react";

// A → B → A starts a new read even though the parameters match the first A.
// Compare this token by identity, keeping the last response for preview only.
export function useReadKey(params, revision = 0) {
  return useMemo(() => ({ params, revision }), [params, revision]);
}

// The router applies a URL a moment later and React shows it in a transition. Until then an edit
// that started from the rendered URL would drop the edit before it, also one of another list.
const writing = new WeakMap();

// The query string with the edits that are still on their way. A controlled field that waited for
// the router would be reset after every key: the caret jumps and an IME loses its composition.
export function useUrlParams() {
  const navigate = useNavigate();
  const rendered = useLocation();
  const router = useContext(UNSAFE_DataRouterContext)?.router;
  const [search, show] = useOptimistic(rendered.search, (current, change) => {
    const next = new URLSearchParams(current);
    change(next);
    return next.toString();
  });
  const params = useMemo(() => new URLSearchParams(search), [search]);
  // change() gets the latest parameters and edits them in place. It also runs while rendering.
  const edit = useCallback((change, state, { replace = true } = {}) => {
    const latest = writing.get(router) ?? router?.state.location ?? rendered;
    const next = new URLSearchParams(latest.search);
    // The router has already left this page, so the filter would land on another one.
    if (latest.pathname !== rendered.pathname) return next;
    const before = next.toString();
    change(next);
    const target = {
      pathname: latest.pathname,
      search: next.toString(),
      state: state === undefined ? latest.state : state,
    };
    async function write() {
      if (router) writing.set(router, target);
      try {
        await navigate("?" + target.search, { replace, preventScrollReset: true, state: target.state });
      } finally {
        if (router && writing.get(router) === target) writing.delete(router);
      }
    }
    // Only the history state changes: there is nothing to show ahead of the router.
    if (target.search === before) write();
    else startTransition(async () => {
      show(change);
      await write();
    });
    return next;
  }, [navigate, rendered, router, show]);
  return [params, edit];
}

// URL is the source of truth, including Back and opening/closing a dossier.
// Typing shows at once and asks the server after a pause: meanwhile `applied` keeps the previous
// filters. Any other change, Reset or Back does not wait and takes the typed text along.
export default function useListView(prefix, defaults, onWrite) {
  const [params, edit] = useUrlParams();
  const field = (key) => (prefix ? `${prefix}_${key}` : key);
  const read = (source) => Object.fromEntries(
    Object.entries(defaults).map(([key, fallback]) => {
      const raw = source.get(field(key));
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
  const view = read(params);
  const shown = JSON.stringify(view);
  const [typed, setTyped] = useState(null);
  const typing = typed?.shown === shown && JSON.stringify(typed.applied) !== shown;
  const applied = typing ? typed.applied : view;
  useEffect(() => {
    if (!typed) return;
    const timer = setTimeout(() => setTyped(null), 300);
    return () => clearTimeout(timer);
  }, [typed]);
  const write = (patch, state) => edit((next) => {
    onWrite?.(next);
    const changes = typeof patch === "function" ? patch(read(next)) : patch;
    for (const [key, value] of Object.entries(changes)) {
      if (value === defaults[key] || value === "" || value == null)
        next.delete(field(key));
      else
        next.set(field(key), typeof value === "boolean" ? (value ? "1" : "0") : String(value));
    }
  }, state);
  function update(patch, state) {
    setTyped(null);
    write(patch, state);
  }
  function type(patch) {
    setTyped({ shown: JSON.stringify(read(write(patch))), applied });
  }
  return [view, update, { type, typing, applied }];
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
