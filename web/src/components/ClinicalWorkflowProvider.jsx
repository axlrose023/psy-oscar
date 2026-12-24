import { useEffect } from "react";
import config from "../config/clinical-workflow.json";
import { ClinicalWorkflowContext } from "../lib/clinical-workflow.jsx";

export function ClinicalWorkflowProvider({
  children,
  availability = config.enabled,
}) {
  useEffect(() => {
    document.body.dataset.workspace = availability ? "enabled" : "previous";
    return () => {
      delete document.body.dataset.workspace;
    };
  }, [availability]);
  return (
    <ClinicalWorkflowContext.Provider value={{ enabled: availability }}>
      {children}
    </ClinicalWorkflowContext.Provider>
  );
}
