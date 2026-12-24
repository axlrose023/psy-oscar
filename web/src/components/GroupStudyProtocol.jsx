import { useGuidance } from "../help/guidance-context.js";
import { useGuidanceAction } from "../help/guidance-context.js";
import { GuideSlot } from "../help/Guidance.jsx";
import { GuideTrigger } from "../help/Guide.jsx";
import DateField from "./DateField.jsx";
import ClimateCollection from "./ClimateCollection.jsx";
import Icon from "./Icon.jsx";
import "../wellbeing.css";
import { downloadBase64 } from "../lib/downloads.js";
import { useEffect, useId, useRef, useState } from "react";
import { groupStudies } from "../api/index.js";
import { GROUP_METHODS } from "../lib/test-labels.js";

const requiredToFinalize = new Set([
  "approved_by",
  "listed",
  "conclusion",
  "recipient",
  "registration",
]);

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

function Editor({ event, rows, onSaved, readOnly, sourceMethod }) {
  const [method, setMethod] = useState(rows[0]?.method || "climate");
  const initial = (name) =>
    rows.find((r) => r.method === name) || empty(event, name);
  const [value, setValue] = useState(() => initial(method));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [missing, setMissing] = useState(null);
  const formRef = useRef(null);
  const messageId = useId();
  const notice = useRef(null);
  useEffect(() => {
    if (missing) formRef.current?.elements.namedItem(missing.key)?.focus();
  }, [missing]);
  useEffect(() => {
    if (error || message) notice.current?.focus();
  }, [error, message]);
  const closed = !!value.finalized_at || readOnly;
  function change(key, v) {
    setValue((old) => ({ ...old, [key]: v }));
    setDirty(true);
    setMessage("");
    setError("");
    if (missing?.key === key) setMissing(null);
  }
  function choose(name) {
    setMethod(name);
    setValue(initial(name));
    setMessage("");
    setError("");
    setMissing(null);
  }
  const guidanceAction = useGuidanceAction();
  const guidance = useGuidance();
  async function save(e) {
    e.preventDefault();
    if (busy || closed) return;
    const finalize = e.nativeEvent.submitter?.value === "finalize";
    const confirm = guidanceAction(finalize ? "group.finish" : "group.save");
    if (finalize) {
      const emptyField = Array.from(e.currentTarget.elements).find(
        (el) => requiredToFinalize.has(el.name) && !el.value.trim(),
      );
      if (emptyField) {
        setMessage("");
        setError("");
        setMissing({ key: emptyField.name });
        return;
      }
    }
    setMissing(null);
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
      if (row.finalized_at || !finalize) confirm({ event: event.id });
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
      name: key,
      "aria-invalid": missing?.key === key || undefined,
      "aria-describedby": missing?.key === key ? messageId : undefined,
      value: value[key] ?? "",
      onChange: (e) => change(key, e.target.value),
      required,
      maxLength: type === "text" || type === "note" ? maxLength : undefined,
    };
    return (
      <label className="field">
        <span className="field-label">
          {label}
          {required && " *"}
        </span>
        {type === "note" ? (
          <textarea className="textarea" rows={2} {...props} />
        ) : type === "date" ? (
          <DateField aria-label={label} {...props} min={key === "ends" ? value.starts : undefined}
            onChange={(iso) => change(key, iso)} />
        ) : (
          <input
            className="input"
            type={type}
            min={type === "number" ? 0 : undefined}
            max={type === "number" ? countLimit(key) : undefined}
            {...props}
          />
        )}
        {missing?.key === key && (
          <small className="group-field-error" id={messageId}>
            Заповніть це поле, щоб завершити протокол.
          </small>
        )}
      </label>
    );
  }
  function countLimit(key) {
    if (key === "excluded") return value.received || 0;
    if (key === "received" && value.listed !== "" && value.listed != null)
      return value.listed;
    return 100000;
  }
  return (
    <form className="ef-block group-study" ref={formRef} onSubmit={save}>
      <GuideSlot ambient goals={event.participants?.length ? "group" : "group screen"} number={3} record="event" recordId={event.id} bindRecord detailsTopic="group"
        target={!closed ? (value.revision > 0 ? "group.finish" : "group.save") : undefined}
        action={guidance?.run?.confirmed["group.finish"] ? "Протокол зафіксовано. Якщо захід проведено й кнопка «Виконано» доступна, підтвердьте проведення окремо."
          : closed ? "Перегляньте збережений протокол дослідження."
          : value.revision > 0 ? "Звірте «Ким затверджено» й чисельність. Потім скористайтеся «Завершити й зафіксувати»."
          : "Для паперових бланків оберіть методику, перенесіть показники й натисніть «Зберегти чернетку». Для одноразових посилань розгорніть «Анонімне опитування»."} />
      <div className="group-study-method">
        <label className="field">
          <span className="field-label">Методика групового дослідження</span>
          <select
            className="select"
            value={method}
            disabled={busy || dirty || !!sourceMethod}
            onChange={(e) => choose(e.target.value)}
          >
            {Object.entries(GROUP_METHODS).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
                {rows.some((r) => r.method === key) ? " · внесено" : ""}
              </option>
            ))}
          </select>
        </label>
        <GuideTrigger topic="group" capabilities={{ groupWrite: !closed }} />
      </div>
      <p className="hint">
        Зведення за паперовими бланками підрозділу. Вносьте лише групові
        показники.
      </p>
      <fieldset className="group-study-plan" disabled={closed || busy}>
        <legend>План дослідження</legend>
        <div className="group-fields">
          {field("unit", "Підрозділ", "text", true)}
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
        </div>
        {field("basis", "Підстава проведення", "text", true)}
        <div className="group-fields">
          {field("starts", "Початок", "date", true)}
          {field("ends", "Завершення", "date", true)}
        </div>
        {field("approved_by", "Ким затверджено")}
        <section className="group-study-section">
          <h4>Облік бланків</h4>
          {field("listed", "Чисельність за списком на день завершення", "number")}
          <div className="group-fields">
            {field("received", "Отримано", "number", true)}
            {field("excluded", "Виключено", "number", true)}
          </div>
          {Number(value.excluded) > 0 &&
            field("exclusion_reason", "Причина виключення", "note", true, 4000)}
        </section>
        <details className="group-study-indicators">
          <summary className="disclosure-control">
            Показники за запитаннями
            <Icon className="disclosure-chevron" name="chevron" size={16} />
          </summary>
          <div className="group-study-indicator-list">
            <div className="group-fields">
              {field("previous_date", "Дата попереднього дослідження", "date")}
              {field("previous_total", "Прийнято бланків тоді", "number")}
            </div>
            {(value.indicators || []).map((row, i) => (
              <fieldset key={i} className="group-study-indicator">
                <legend>Показник {i + 1}</legend>
                <div className="group-fields group-indicator-fields">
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
                </div>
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
          </div>
        </details>
        <section className="group-study-section">
          <h4>Висновок і реєстрація</h4>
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
        </section>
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
        <p className="ef-error" role="alert" ref={notice} tabIndex={-1}>
          {error}
        </p>
      )}
      {message && (
        <p role="status" ref={notice} tabIndex={-1}>
          {message}
        </p>
      )}
      {!closed && (
        <div className="ef-footer-actions">
          <button data-guide="group.save" type="submit" className="btn primary small" disabled={busy}>
            Зберегти чернетку
          </button>
          {value.revision > 0 && (
            <button
              type="submit"
              data-guide="group.finish"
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

export default function GroupStudyProtocol({ event, sourceMethod }) {
  const [open, setOpen] = useState(!!sourceMethod);
  const [climateOpen, setClimateOpen] = useState(false);
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  const heading = useRef(null);
  const source = rows?.find((row) => row.method === sourceMethod && row.finalized_at);
  useEffect(() => {
    if (!sourceMethod || (!rows && !error) || !open) return;
    heading.current?.scrollIntoView?.({ block: "start" });
    heading.current?.focus({ preventScroll: true });
  }, [sourceMethod, rows, error, open]);
  useEffect(() => {
    if (!open) return;
    let live = true;
    groupStudies
      .list(event.id)
      .then((result) => {
        if (live) {
          setRows(result);
          setError("");
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [open, event.id]);
  return (
    <div>
    <GuideSlot ambient goals={event.participants?.length ? "group" : "group screen"} priority={15} enabled={!open} record="event" recordId={event.id} target="group.open" detailsTopic="group"
      action="Відкрийте «Групові дослідження» у цьому заході." />
    <details
      className="ef-block group-study-disclosure"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary ref={heading} data-guide="group.open" className="disclosure-control">
        Групові дослідження
        <Icon className="disclosure-chevron" name="chevron" size={16} />
      </summary>
      {open && !rows && !error && <GuideSlot goals="group" record="event" recordId={event.id}
        action="Зачекайте, поки відкриються дані групового дослідження." />}
      {(error || (rows && sourceMethod && !source)) &&
        <p role="alert">{sourceMethod ? "Запис недоступний." : error}</p>}
      {open && !rows && !error && <p role="status">Завантаження…</p>}
      {open && !sourceMethod && (
        <details
          className="group-study-disclosure group-study-anonymous"
          onToggle={(e) => setClimateOpen(e.currentTarget.open)}
        >
          <summary className="disclosure-control">
            Анонімне опитування
            <Icon className="disclosure-chevron" name="chevron" size={16} />
          </summary>
          {climateOpen && <ClimateCollection id={event.id} />}
        </details>
      )}
      {rows && (!sourceMethod || source) && (
        <Editor
          key={event.id}
          event={event}
          rows={sourceMethod ? [source] : rows}
          sourceMethod={sourceMethod}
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
    </div>
  );
}
