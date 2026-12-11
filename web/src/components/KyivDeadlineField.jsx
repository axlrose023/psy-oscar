import DateField from "./DateField.jsx";

export default function KyivDeadlineField({ value, onChange, disabled, required, inputRef }) {
  const [day = "", time = ""] = (value || "").split("T");
  return (
    <fieldset className="deadline-fields">
      <legend className="field-label">Строк виконання (Київ){required && " *"}</legend>
      <label className="field">
        <span className="field-label">Дата</span>
        <DateField inputRef={inputRef} aria-label="Дата" value={day} disabled={disabled} required={required || !!time}
          onChange={(next) => onChange(next ? next + "T" + time : "")} />
      </label>
      <label className="field">
        <span className="field-label">Час</span>
        <input type="time" className="input" value={time} disabled={disabled}
          required={required || !!day}
          onChange={(e) => onChange(day || e.target.value ? day + "T" + e.target.value : "")} />
      </label>
    </fieldset>
  );
}
