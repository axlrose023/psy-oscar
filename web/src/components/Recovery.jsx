import { useEffect, useState } from "react";
import { recovery } from "../api/index.js";
import { pickerLabel } from "../lib/people.js";

export function RecoveryHistory({ person, id, onOpen, onNew }) {
  const [state, setState] = useState(null);
  useEffect(() => {
    let active = true;
    recovery
      .history(id)
      .then((v) => {
        if (active) setState(v);
      })
      .catch((e) => {
        if (active) setState({ error: e.message });
      });
    return () => {
      active = false;
    };
  }, [id]);
  if (!state || state.error)
    return state?.error ? (
      <p className="hint">Історія відновлення недоступна. {state.error}</p>
    ) : null;
  return (
    <section className="ef-block">
      <h3>Відновлення</h3>
      {state.items.length ? (
        <ul>
          {state.items.map((i) => (
            <li key={i.id}>
              <button className="text-btn" onClick={() => onOpen(i.id)}>
                {i.date} · {i.label}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="hint">Підтверджених зустрічей поки немає.</p>
      )}
      {state.can_create && (
        <button
          className="btn small"
          onClick={() =>
            onNew({ id, label: pickerLabel(person), unit: person?.department })
          }
        >
          Запланувати відновлення
        </button>
      )}
    </section>
  );
}

export function RecoveryFields({
  data,
  onChange,
  disabled,
  completed,
  individual,
  history,
  onCorrect,
  people,
}) {
  return (
    <section className="ef-block">
      <div className="ef-block-label">Професійний запис відновлення</div>
      <p className="hint">
        {people.length === 1
          ? "Доступ мають фахівці, які ведуть цю зустріч і мають доступ до супроводу людини."
          : "Запишіть загальні спостереження групи. Індивідуальну консультацію можна оформити у картці людини."}
      </p>
      <div className="row-2-1">
        <label className="field">
          <span className="field-label">Метод відновлення</span>
          <input
            className="input"
            disabled={disabled}
            value={data.method || ""}
            onChange={(e) => onChange("method", e.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">Фактична тривалість, хв</span>
          <input
            className="input"
            type="number"
            min="1"
            max="1440"
            disabled={disabled}
            value={data.minutes ?? ""}
            onChange={(e) =>
              onChange(
                "minutes",
                e.target.value ? Number(e.target.value) : null,
              )
            }
          />
        </label>
      </div>
      {[
        ["observation", "Спостереження"],
        ["conclusion", "Висновок"],
        ["recommendation", "Рекомендації"],
      ].map(([k, v]) => (
        <label className="field" key={k}>
          <span className="field-label">{v}</span>
          <textarea
            aria-label={v}
            className="textarea"
            rows="2"
            disabled={disabled}
            value={data[k] || ""}
            onChange={(e) => onChange(k, e.target.value)}
          />
        </label>
      ))}
      {completed && (
        <>
          <label className="field">
            <span className="field-label">Фактично присутні</span>
            <input
              className="input"
              type="number"
              min="0"
              max={individual ? 1 : undefined}
              value={data.actual_count ?? ""}
              disabled={disabled}
              onChange={(e) =>
                onChange(
                  "actual_count",
                  e.target.value === "" ? null : Number(e.target.value),
                )
              }
            />
          </label>
          {!individual && (
            <Attendance
              people={people}
              value={data.confirmed || []}
              disabled={disabled}
              onChange={(ids) => onChange("confirmed", ids)}
            />
          )}
          {!disabled && (
            <>
              <label className="field">
                <span className="field-label">Підстава уточнення</span>
                <input
                  className="input"
                  value={data.reason || ""}
                  onChange={(e) => onChange("reason", e.target.value)}
                />
              </label>
              <button
                type="button"
                className="btn"
                disabled={!data.reason?.trim()}
                onClick={onCorrect}
              >
                Зберегти уточнення
              </button>
            </>
          )}
        </>
      )}
      {history?.length > 0 && (
        <details>
          <summary>Історія професійного запису</summary>
          <ul>
            {history.map((h) => (
              <li key={h.revision}>
                {h.date.slice(0, 10)} · Редакція {h.revision}
                {h.reason && " · " + h.reason}
                <details>
                  <summary>Переглянути запис</summary>
                  {h.actual_count != null && (
                    <p>Фактична кількість · {h.actual_count}</p>
                  )}
                  {h.snapshot.minutes && (
                    <p>Тривалість · {h.snapshot.minutes} хв</p>
                  )}
                  {h.snapshot.confirmed?.length > 0 && (
                    <p>
                      Поіменно ·{" "}
                      {h.snapshot.confirmed
                        .map(
                          (id) =>
                            people.find((p) => p.id === id)?.label || "Учасник",
                        )
                        .join(", ")}
                    </p>
                  )}
                  {[
                    "method",
                    "observation",
                    "conclusion",
                    "recommendation",
                  ].map((k) => h.snapshot[k] && <p key={k}>{h.snapshot[k]}</p>)}
                </details>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

export function Attendance({ people, value, onChange, disabled = false }) {
  if (!people.length) return null;
  return (
    <fieldset className="ef-block" disabled={disabled}>
      <legend>Присутність за іменами</legend>
      <p className="hint">
        Позначте людей, чию присутність підтверджено. Решта враховується лише у
        загальній кількості.
      </p>
      {people.map((p) => (
        <label key={p.id} className="check-row">
          <input
            type="checkbox"
            checked={value.includes(p.id)}
            onChange={(e) =>
              onChange(
                e.target.checked
                  ? [...value, p.id]
                  : value.filter((id) => id !== p.id),
              )
            }
          />{" "}
          {p.label}
        </label>
      ))}
    </fieldset>
  );
}
