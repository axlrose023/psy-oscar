import ClimateCollection from "./ClimateCollection.jsx";
import "../wellbeing.css";
import { downloadBase64 } from "../lib/downloads.js";
import { useEffect, useState } from "react";
import { groupStudies } from "../api/index.js";

const methods = {
  climate: "Соціально-психологічний клімат",
  sociometry: "Соціометричне дослідження",
  morale: "Морально-психологічний стан",
  readiness: "Готовність до виконання обов’язків",
  leadership: "Авторитет і лідерство",
};

function empty(event, method) {
  return {
    method,
    unit: event.target_unit || "",
    basis: "",
    planned: true,
    starts: event.date,
    ends: event.date,
    approved_by: "",
    listed: "",
    received: 0,
    excluded: 0,
    exclusion_reason: "",
    indicators: [],
    previous_date: "",
    previous_total: "",
    comparison: "",
    conclusion: "",
    recipient: "",
    registration: "",
    revision: 0,
  };
}

function Editor({ event, rows, onSaved, readOnly }) {
  const [method, setMethod] = useState(rows[0]?.method || "climate");
  const initial = (name) =>
    rows.find((r) => r.method === name) || empty(event, name);
  const [value, setValue] = useState(() => initial(method));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const closed = !!value.finalized_at || readOnly;
  function change(key, v) {
    setValue((old) => ({ ...old, [key]: v }));
    setDirty(true);
    setMessage("");
    setError("");
  }
  function choose(name) {
    setMethod(name);
    setValue(initial(name));
    setMessage("");
    setError("");
  }
  async function save(e) {
    e.preventDefault();
    if (busy || closed) return;
    const finalize = e.nativeEvent.submitter?.value === "finalize";
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const body = Object.fromEntries(
        Object.keys(empty(event, method)).map((k) => [k, value[k]]),
      );
      const row = await groupStudies.save(event.id, {
        ...body,
        previous_date: value.previous_date || null,
        previous_total:
          value.previous_total === "" || value.previous_total == null
            ? null
            : Number(value.previous_total),
        indicators: (value.indicators || []).map((r) => ({
          ...r,
          count: Number(r.count),
          previous_count:
            r.previous_count === "" || r.previous_count == null
              ? null
              : Number(r.previous_count),
        })),
        listed:
          value.listed == null || value.listed === ""
            ? null
            : Number(value.listed),
        received: Number(value.received),
        excluded: Number(value.excluded),
        finalize,
      });
      setValue(row);
      onSaved(row);
      setDirty(false);
      setMessage(finalize ? "Протокол завершено" : "Чернетку збережено");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  async function download(form) {
    setBusy(true);
    setError("");
    try {
      const file = await groupStudies.document(event.id, method, form);
      downloadBase64(
        file.data,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        file.filename,
      );
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  function field(key, label, type = "text", required = false, maxLength = 200) {
    const props = {
      value: value[key] ?? "",
      onChange: (e) => change(key, e.target.value),
      required,
      maxLength,
    };
    return (
      <label className="field">
        <span className="field-label">
          {label}
          {required && " *"}
        </span>
        {type === "note" ? (
          <textarea className="input" rows={2} {...props} />
        ) : (
          <input
            className="input"
            type={type}
            min={type === "number" ? 0 : undefined}
            max={type === "number" ? 100000 : undefined}
            {...props}
          />
        )}
      </label>
    );
  }
  return (
    <form className="ef-block group-study" onSubmit={save}>
      <label className="field">
        <span className="field-label">Методика групового дослідження</span>
        <select
          className="select"
          value={method}
          disabled={busy || dirty}
          onChange={(e) => choose(e.target.value)}
        >
          {Object.entries(methods).map(([key, name]) => (
            <option key={key} value={key}>
              {name}
              {rows.some((r) => r.method === key) ? " · внесено" : ""}
            </option>
          ))}
        </select>
      </label>
      <p className="hint">
        Зведення за паперовими бланками підрозділу. Вносьте лише групові
        показники.
      </p>
      <fieldset disabled={closed || busy}>
        <legend>План дослідження</legend>
        {field("unit", "Підрозділ", "text", true)}
        {field("basis", "Підстава проведення", "text", true)}
        <label className="field">
          <span className="field-label">Вид дослідження</span>
          <select
            className="select"
            value={String(value.planned)}
            onChange={(e) => change("planned", e.target.value === "true")}
          >
            <option value="true">Планове</option>
            <option value="false">Позапланове</option>
          </select>
        </label>
        <div className="group-fields">
          {field("starts", "Початок", "date", true)}
          {field("ends", "Завершення", "date", true)}
        </div>
        {field("approved_by", "Ким затверджено")}
        <h4>Облік бланків</h4>
        {field("listed", "Чисельність за списком на день завершення", "number")}
        <div className="group-fields">
          {field("received", "Отримано", "number", true)}
          {field("excluded", "Виключено", "number", true)}
        </div>
        {Number(value.excluded) > 0 &&
          field("exclusion_reason", "Причина виключення", "note", true, 4000)}
        <details>
          <summary>Показники за запитаннями</summary>
          <div className="group-fields">
            {field("previous_date", "Дата попереднього дослідження", "date")}
            {field("previous_total", "Прийнято бланків тоді", "number")}
          </div>
          {(value.indicators || []).map((row, i) => (
            <fieldset key={i}>
              <legend>Показник {i + 1}</legend>
              {Object.entries({
                question: "Запитання",
                option: "Варіант відповіді",
                count: "Кількість зараз",
                previous_count: "Кількість тоді",
              }).map(([key, label]) => (
                <label className="field" key={key}>
                  <span className="field-label">{label}</span>
                  <input
                    className="input"
                    type={key.includes("count") ? "number" : "text"}
                    min={key.includes("count") ? 0 : undefined}
                    maxLength={200}
                    required={key !== "previous_count"}
                    value={row[key] ?? ""}
                    onChange={(e) =>
                      change(
                        "indicators",
                        value.indicators.map((item, j) =>
                          j === i ? { ...item, [key]: e.target.value } : item,
                        ),
                      )
                    }
                  />
                </label>
              ))}
              <button
                type="button"
                className="btn ghost small"
                onClick={() =>
                  change(
                    "indicators",
                    value.indicators.filter((_, j) => j !== i),
                  )
                }
              >
                Прибрати показник
              </button>
            </fieldset>
          ))}
          <button
            type="button"
            className="btn ghost small"
            onClick={() =>
              change("indicators", [
                ...(value.indicators || []),
                { question: "", option: "", count: "", previous_count: "" },
              ])
            }
          >
            Додати показник
          </button>
        </details>
        {field(
          "comparison",
          "Порівняння з попереднім дослідженням",
          "note",
          false,
          4000,
        )}
        {field("conclusion", "Висновок психолога", "note", false, 4000)}
        <div className="group-fields">
          {field("recipient", "Адресат")}
          {field("registration", "Реєстрація звіту")}
        </div>
      </fieldset>
      {value.revision > 0 && !dirty && (
        <p>
          Узяли участь {value.received} із {value.listed ?? "—"} · Для
          розрахунку прийнято {value.accepted} · Охоплення{" "}
          {value.coverage == null ? "не визначено" : value.coverage + "%"}
        </p>
      )}
      {value.finalized_at && (
        <p>
          Зафіксовано {new Date(value.finalized_at).toLocaleDateString("uk-UA")}
        </p>
      )}
      {value.revision > 0 && !dirty && (
        <div className="ef-footer-actions" aria-label="Документи дослідження">
          {Object.entries({
            V: "Графік",
            ...(value.finalized_at ? { VI: "Протокол", VII: "Звіт" } : {}),
          }).map(([form, title]) => (
            <button
              key={form}
              type="button"
              disabled={busy}
              className="btn ghost small"
              onClick={() => download(form)}
            >
              {title} · DOCX
            </button>
          ))}
        </div>
      )}
      {error && (
        <p className="ef-error" role="alert">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {!closed && (
        <div className="ef-footer-actions">
          <button type="submit" className="btn primary small" disabled={busy}>
            Зберегти чернетку
          </button>
          {value.revision > 0 && (
            <button
              type="submit"
              value="finalize"
              className="btn ghost small"
              disabled={busy}
            >
              Завершити й зафіксувати
            </button>
          )}
          {dirty && (
            <button
              type="button"
              className="btn ghost small"
              disabled={busy}
              onClick={() => {
                choose(method);
                setDirty(false);
              }}
            >
              Скасувати зміни
            </button>
          )}
        </div>
      )}
    </form>
  );
}

export default function GroupStudyProtocol({ event }) {
  const [open, setOpen] = useState(false);
  const [climateOpen, setClimateOpen] = useState(false);
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    let live = true;
    groupStudies
      .list(event.id)
      .then((result) => {
        if (live) setRows(result);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [open, event.id]);
  return (
    <details
      className="ef-block"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>Групові дослідження</summary>
      {error && <p role="alert">{error}</p>}
      {open && !rows && !error && <p role="status">Завантаження…</p>}
      {open && (
        <details
          className="ef-block"
          onToggle={(e) => setClimateOpen(e.currentTarget.open)}
        >
          <summary>Анонімне опитування</summary>
          {climateOpen && <ClimateCollection id={event.id} />}
        </details>
      )}
      {rows && (
        <Editor
          key={event.id}
          event={event}
          rows={rows}
          readOnly={event.is_archived || event.status === "cancelled"}
          onSaved={(row) =>
            setRows((old) => [
              ...old.filter((r) => r.method !== row.method),
              row,
            ])
          }
        />
      )}
    </details>
  );
}
