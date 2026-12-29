import { reviewLabels, specialistStatus, validityLabels } from "../lib/test-labels.js";

const recordLabels = {
  empty: "Запис без показників",
  note: "Нотатка психолога",
  partial: "Повноту показників не підтверджено",
};

export default function TestResultStatus({ result }) {
  const status = result.validity || (
    !result.attempt_id && result.is_valid === false ? "manual_invalid" : "not_evaluated"
  );
  const invalid = status === "invalid" || status === "manual_invalid";
  return (
    <>
      {recordLabels[result.record_kind] && <small className="sub">{recordLabels[result.record_kind]}</small>}
      <small className="sub" style={invalid ? { color: "#C0392B" } : undefined}>
        {validityLabels[status] || validityLabels.not_evaluated}
      </small>
      {result.record_warning && <small className="sub">{result.record_warning}</small>}
      {result.validity_flags?.map((flag) => (
        <small className="sub" key={flag}>{flag}</small>
      ))}
      {result.attempt_id && (
        <small className="sub">{reviewLabels[specialistStatus(result)]}</small>
      )}
    </>
  );
}
