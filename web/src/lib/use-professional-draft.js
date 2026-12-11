import { useCallback, useEffect, useMemo, useState } from "react";
import { workspace } from "../api/index.js";

// The source revision and the private draft version guard different concurrent edits.
export function useProfessionalDraft(
  kind,
  id,
  revision,
  fields,
  dirty,
  enabled = true,
) {
  const subject = useMemo(() => ({ kind, id, revision }), [kind, id, revision]);
  const [attempt, setAttempt] = useState(0);
  const [snapshot, setSnapshot] = useState(null);
  const state = snapshot?.subject === subject ? snapshot : null;
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const serialized = JSON.stringify(dirty ? fields : {});
  useEffect(() => {
    if (!enabled || !id || revision == null) return;
    let active = true;
    workspace
      .draft(kind, id)
      .then((row) => {
        if (!active) return;
        if (row.source_revision !== revision)
          throw new Error("Запис оновлено. Відкрийте його знову.");
        setSnapshot({
          subject,
          row,
          offer: Object.keys(row.fields).length > 0,
        });
      })
      .catch((e) => {
        if (active) setSnapshot({ subject, error: e.message });
      });
    window.addEventListener("online", reload);
    return () => {
      active = false;
      window.removeEventListener("online", reload);
    };
  }, [enabled, id, kind, revision, subject, attempt, reload]);
  const saved =
    !!state?.row &&
    !state.offer &&
    !state.error &&
    JSON.stringify(state.row.fields) === serialized;
  useEffect(() => {
    if (
      !enabled ||
      !state?.row ||
      state.offer ||
      state.saving ||
      state.error ||
      saved
    )
      return;
    const timer = setTimeout(() => {
      setSnapshot((s) => (s === state ? { ...s, saving: true } : s));
      workspace
        .saveDraft(kind, id, {
          version: state.row.version,
          source_revision: revision,
          fields: JSON.parse(serialized),
        })
        .then((row) => {
          setSnapshot((s) => (s?.subject === subject ? { subject, row } : s));
        })
        .catch((e) => {
          setSnapshot((s) =>
            s?.subject === subject
              ? { ...s, saving: false, error: e.message }
              : s,
          );
        });
    }, 450);
    return () => clearTimeout(timer);
  }, [enabled, id, kind, revision, subject, serialized, saved, state]);
  function restore(apply) {
    if (apply(state.row.fields) === false) return;
    setSnapshot((s) => ({ ...s, offer: false }));
  }
  function useCurrent() {
    setSnapshot((s) => ({ ...s, offer: false }));
  }
  return {
    useCurrent,
    active: enabled && !!id,
    dirty,
    saved,
    state,
    restore,
    reload,
  };
}
