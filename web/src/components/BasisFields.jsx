import DateField from "./DateField.jsx";
const bases = {
  "": "Не вказано",
  self: "Самозвернення",
  referral: "Направлення керівника",
  psychologist: "Ініціатива психолога",
};
export default function BasisFields({ notes, setNotes, disabled = false }) {
  const set = (key, value) => setNotes((old) => ({ ...old, [key]: value }));
  return (
    <fieldset disabled={disabled} className="care-fields">
      <label>
        Підстава
        <select
          className="select"
          value={notes.basis}
          onChange={(e) =>
            setNotes((n) => ({
              ...n,
              basis: e.target.value,
              basis_detail: "",
              referral_date: null,
              referral_number: "",
            }))
          }
        >
          {Object.entries(bases).map(([v, n]) => (
            <option key={v} value={v}>
              {n}
            </option>
          ))}
        </select>
      </label>
      {!!notes.basis && (
        <label>
          {
            {
              self: "Причина звернення",
              referral: "Назва документа",
              psychologist: "Ім’я психолога",
            }[notes.basis]
          }
          <input
            className="input"
            required
            value={notes.basis_detail}
            onChange={(e) => set("basis_detail", e.target.value)}
          />
        </label>
      )}
      {notes.basis === "referral" && (
        <>
          <label>
            Дата направлення
            <DateField aria-label="Дата направлення"
              required
              value={notes.referral_date || ""}
              onChange={(iso) => set("referral_date", iso)}
            />
          </label>
          <label>
            Номер направлення
            <input
              className="input"
              required
              value={notes.referral_number}
              onChange={(e) => set("referral_number", e.target.value)}
            />
          </label>
        </>
      )}
    </fieldset>
  );
}
