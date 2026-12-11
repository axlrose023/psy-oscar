import { createContext, useContext } from "react";

export const WORKSPACE_STORAGE_KEY = "psy_clinical_workspace_v1";
export const ClinicalWorkflowContext = createContext({
  enabled: false,
  available: true,
  setEnabled: () => {},
  error: "",
});
export const useClinicalWorkflow = () => useContext(ClinicalWorkflowContext);

export function accountKey(suffix) {
  try {
    const token = localStorage.getItem("psy_token");
    const id = JSON.parse(
      atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")),
    ).sub;
    return `psy_workspace:${id}:${suffix}`;
  } catch {
    return `psy_workspace:local:${suffix}`;
  }
}
export function readIds(key) {
  try {
    const value = JSON.parse(localStorage.getItem(accountKey(key)) || "[]");
    return Array.isArray(value)
      ? value.filter((v) => typeof v === "string")
      : [];
  } catch {
    return [];
  }
}
export function markRecent(id) {
  try {
    localStorage.setItem(
      accountKey("recent"),
      JSON.stringify(
        [id, ...readIds("recent").filter((v) => v !== id)].slice(0, 20),
      ),
    );
  } catch {
    /* Optional convenience only. */
  }
}
export const safeReturn = (value, fallback = "/respondents") =>
  typeof value === "string" && value.startsWith("/") && !value.startsWith("//")
    ? value
    : fallback;

export function adaptationStagePath(periodId, stageId) {
  return `/adaptation/periods/${periodId}?stage=${stageId}`;
}
