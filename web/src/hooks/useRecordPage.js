import { useEffect, useState } from "react";

export default function useRecordPage(list, params, size = 20, refreshKey) {
  const scope = params ? JSON.stringify(params) : "";
  const [position, setPosition] = useState(null);
  const [response, setResponse] = useState(null);
  const [revision, retry] = useState(0);
  const page = position?.scope === scope ? position.page : 1;
  useEffect(() => {
    if (!scope) return;
    let active = true;
    list({ ...JSON.parse(scope), page, page_size: size })
      .then(({ items, total = items.length }) => {
        if (!active) return;
        const last = Math.max(1, Math.ceil(total / size));
        if (page > last) setPosition({ scope, page: last });
        else setResponse({ scope, page, revision, items, total });
      })
      .catch((error) => {
        if (active)
          setResponse({ scope, page, revision, error: error.message });
      });
    return () => {
      active = false;
    };
  }, [list, scope, page, size, revision, refreshKey]);
  const current =
    response?.scope === scope &&
    response.page === page &&
    response.revision === revision
      ? response
      : null;
  return {
    items: current?.items || [],
    total: response?.scope === scope ? response.total : undefined,
    error: current?.error,
    page,
    size,
    loading: !!scope && !current,
    setPage: (next) => setPosition({ scope, page: next }),
    retry: () => retry((value) => value + 1),
  };
}
