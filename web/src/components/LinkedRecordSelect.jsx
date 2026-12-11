import { useId, useState } from "react";
import useRecordPage from "../hooks/useRecordPage.js";
import { includeLinked } from "../lib/clinical-document-options.js";
import RecordPager from "./RecordPager.jsx";
import DateField from "./DateField.jsx";

export default function LinkedRecordSelect({
  label,
  respondentId,
  list,
  format,
  value,
  onChange,
  stored,
  exclude,
  disabled = false,
  hint,
  dateField = "date",
  empty = "— Не прив’язано —",
}) {
  const inputId = useId();
  const [chosen, setChosen] = useState(null);
  const [day, setDay] = useState("");
  const dateFilter =
    day &&
    (dateField === "date"
      ? { date__gte: day, date__lte: day }
      : { [dateField]: day });
  const records = useRecordPage(
    list,
    respondentId && !disabled
      ? { respondent_id: respondentId, ...dateFilter }
      : null,
  );
  const selected =
    chosen?.person === respondentId && chosen.row?.id === value
      ? chosen.row
      : stored;
  const options = includeLinked(records.items, selected).filter(
    (row) => row.id !== exclude,
  );
  const description = respondentId ? hint : "Спочатку оберіть респондента";
  return (
    <div className="field linked-record-field">
      <label className="field-label" htmlFor={inputId}>
        {label}
      </label>
      <select
        className="select"
        id={inputId}
        aria-describedby={description ? inputId + "-hint" : undefined}
        value={value}
        disabled={disabled || !respondentId || records.loading}
        onChange={(event) => {
          const id = event.target.value;
          const row = options.find((option) => option.id === id);
          setChosen({ person: respondentId, row });
          onChange(id, row);
        }}
      >
        <option value="">{empty}</option>
        {value && !options.some((row) => row.id === value) && (
          <option value={value}>Збережений запис · {value.slice(-8)}</option>
        )}
        {options.map((row) => (
          <option key={row.id} value={row.id}>
            {format(row)}
          </option>
        ))}
      </select>
      <div className="linked-record-details">
        {description && (
          <small id={inputId + "-hint"} className="hint">
            {description}
          </small>
        )}
        <RecordPager records={records} label={`Сторінки · ${label}`} />
        {respondentId && !disabled && (day || records.total > records.size) && (
          <details className="record-date-filter">
            <summary>Знайти за датою</summary>
            <label htmlFor={inputId + "-date"} className="field-label">
              Дата запису
            </label>
            <DateField
              id={inputId + "-date"}
              value={day}
              onChange={(value) => setDay(value || "")}
            />
            {day && !records.loading && !records.error && records.total === 0 && (
              <small className="hint">За обрану дату записів немає.</small>
            )}
          </details>
        )}
      </div>
    </div>
  );
}
