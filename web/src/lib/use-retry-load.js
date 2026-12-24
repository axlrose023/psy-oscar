import { useCallback, useEffect, useState } from "react";

// One read with its retry. The answer counts only for the request that is on the screen now.
export default function useRetryLoad(load) {
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState(null);
  useEffect(() => {
    let live = true;
    load()
      .then((data) => {
        if (live) setResponse({ load, attempt, data });
      })
      .catch((e) => {
        if (live) setResponse({ load, attempt, error: e.message });
      });
    return () => {
      live = false;
    };
  }, [load, attempt]);
  const current = response?.load === load && response.attempt === attempt ? response : null;
  return {
    data: current?.data,
    error: current?.error || "",
    loading: !current,
    retried: attempt > 0,
    retry: useCallback(() => setAttempt((n) => n + 1), []),
    update: (change) => setResponse((old) => ({ ...old, data: change(old.data) })),
  };
}
