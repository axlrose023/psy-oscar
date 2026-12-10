import { useEffect, useState } from "react";
import config from "../config/clinical-workflow.json";
import {
  ClinicalWorkflowContext as Context,
  WORKSPACE_STORAGE_KEY as KEY,
} from "../lib/clinical-workflow.jsx";
export function ClinicalWorkflowProvider({
  children,
  availability = config.enabled,
}) {
  const read = () => {
    try {
      return localStorage.getItem(KEY) !== "0";
    } catch {
      return true;
    }
  };
  const [preference, setPreference] = useState(read),
    [error, setError] = useState("");
  useEffect(() => {
    document.body.dataset.workspace =
      availability && preference ? "enabled" : "previous";
    return () => {
      delete document.body.dataset.workspace;
    };
  }, [availability, preference]);
  useEffect(() => {
    const changed = (e) => {
      if (e.key === KEY || e.key === null) setPreference(read());
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, []);
  const setEnabled = (value) => {
    setPreference(value);
    try {
      localStorage.setItem(KEY, value ? "1" : "0");
      setError("");
    } catch {
      setError(
        "Браузер не зберіг вибір. Після перезавантаження перевірте налаштування.",
      );
    }
  };
  return (
    <Context.Provider
      value={{
        enabled: availability && preference,
        available: availability,
        setEnabled,
        error,
      }}
    >
      {children}
    </Context.Provider>
  );
}
