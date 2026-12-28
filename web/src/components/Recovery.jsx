import { useReadKey } from "../hooks/useListView.js";
import StableResults from "./StableResults.jsx";
import { useEffect, useRef, useState } from "react";
import { validRecoveryAttendance } from "../lib/recovery.js";
import { StatusBadge } from "./StatusBadge.jsx";
import { recovery } from "../api/index.js";
import { formatPlanningDate } from "../lib/planning-calendar.js";
import { fmtKyivDateTime, pickerLabel } from "../lib/people.js";

export function RecoveryHistory({ person, id, revision = 0, onOpen, onNew }) {
  const [state, setState] = useState(null);
  const [retry, setRetry] = useState(0);
  const [pages, setPages] = useState({ upcoming: 0, completed: 0 });
  const key = useReadKey(JSON.stringify([id, pages, retry, revision]));
  const current = state?.key === key ? state : null;
  const known = current || (state?.id === id && !state.error ? state : null);
  useEffect(() => {
    let active = true;
    recovery.history(id, { limit: 20, upcoming_offset: pages.upcoming * 20, completed_offset: pages.completed * 20 }).then((value) => {
      if (active) setState({ key, id, ...value });
    }).catch((e) => {
      if (active) setState({ key, id, error: e.message });
    });
    return () => { active = false; };
  }, [id, pages, key]);


  return (
    <section className="ef-block recovery-history">
      <div className="workspace-section-head">
        <h3>Відновлення</h3>
        {known?.can_create && onNew && <button className="btn small" disabled={!current} onClick={() => onNew({
          id, label: pickerLabel(person), unit: person?.department, personnel_category: person?.personnel_category,
        })}>Запланувати відновлення</button>}
      </div>
      <StableResults label="Зустрічі відновлення" scope={id}
        keepRows={known?.items?.length || known?.upcoming?.length} pending={!current}>
      {!current && <p role="status">Завантаження зустрічей відновлення…</p>}
      {current?.error && <p role="alert">{current.error} <button data-results-nav type="button" className="text-btn" onClick={() => setRetry(n => n + 1)}>Повторити</button></p>}
      {current && !current.error && <>
      {[[current.upcoming || [], "Заплановані та відкриті", "upcoming"], [current.items, "Підтверджена участь", "completed"]].map(([rows, title, group]) =>
        (rows.length > 0 || pages[group] > 0) && <div key={title}>
          <h4 id={"recovery-" + group} tabIndex={-1}>{title}</h4>
          {rows.map(item => <button type="button" key={item.id} className="care-row recovery-row" onClick={() => onOpen(item.id)}>
            <span>{formatPlanningDate(item.date)}</span><strong>{item.label}</strong>{item.status && <StatusBadge status={item.status} />}
          </button>)}
          {(pages[group] > 0 || current["more_" + group]) && (
            <nav className="catalog-actions" aria-label={title}>
              <button data-results-nav={"recovery-" + group} className="btn ghost small" disabled={!pages[group]} onClick={() => setPages({ ...pages, [group]: pages[group] - 1 })}>Назад</button>
              <span>Сторінка {pages[group] + 1}</span>
              <button data-results-nav={"recovery-" + group} className="btn ghost small" disabled={!current["more_" + group]} onClick={() => setPages({ ...pages, [group]: pages[group] + 1 })}>Далі</button>
            </nav>
          )}
        </div>
      )}
      {!current.items.length && !current.upcoming?.length && <p className="hint">Зустрічей відновлення поки немає.</p>}
      </>}
      </StableResults>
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
  canCorrect, editing, onEdit, onCancelEdit, changed,
}) {
  const firstInput = useRef(null);
  const editButton = useRef(null);
  const wasEditing = useRef(false);
  useEffect(() => {
    if (editing) firstInput.current?.focus();
    else if (wasEditing.current) editButton.current?.focus();
    wasEditing.current = editing;
  }, [editing]);
  const invalidCount = !validRecoveryAttendance(data.actual_count, individual, data.confirmed);
  return (
    <section className="ef-block recovery-fields">
      <div className="workspace-section-head">
        <h3 className="ef-block-label">Професійний запис відновлення</h3>
        {canCorrect && !editing && <button ref={editButton} type="button" className="btn ghost small" onClick={onEdit}>Уточнити запис</button>}
      </div>
      <p className="hint">
        {individual
          ? "Доступ мають фахівці, які ведуть цю зустріч і мають доступ до супроводу людини."
          : "Запишіть загальні спостереження групи. Індивідуальну консультацію можна оформити у картці людини."}
      </p>
      <label className="check-row">
        <input
          type="checkbox"
          ref={firstInput}
          checked={Boolean(data.decompression)}
          disabled={disabled}
          onChange={(e) => onChange("decompression", e.target.checked)}
        />{" "}
        Декомпресія
      </label>
      <div className="recovery-method-row">
        <label className="field">
          <span className="field-label">Метод відновлення</span>
          <input
            className="input"
            maxLength={200}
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
            maxLength={5000}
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
          {editing && (
            <>
              <label className="field">
                <span className="field-label">Підстава уточнення</span>
                <input
                  className="input"
                  maxLength={200} disabled={disabled}
                  value={data.reason || ""}
                  onChange={(e) => onChange("reason", e.target.value)}
                />
              </label>
              {invalidCount && <p className="hint">Перевірте кількість присутніх і поіменні відмітки.</p>}
              <div className="care-actions"><button type="button" className="btn ghost" disabled={disabled} onClick={onCancelEdit}>Скасувати уточнення</button>
              <button
                type="button"
                className="btn"
                disabled={disabled || !changed || !data.reason?.trim() || invalidCount}
                onClick={onCorrect}
              >
                Зберегти уточнення
              </button></div>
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
                {fmtKyivDateTime(h.date)} · Редакція {h.revision}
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
                  {h.snapshot.decompression && <p>Декомпресія</p>}
                  {Object.entries({method: "Метод", observation: "Спостереження", conclusion: "Висновок", recommendation: "Рекомендації"}).map(([k,label]) =>
                    h.snapshot[k] && <p key={k}><strong>{label}</strong> · {h.snapshot[k]}</p>)}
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
        Позначте тих, хто був на зустрічі. До особистої історії потраплять лише позначені учасники.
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
