import { useEffect, useRef, useState } from "react";
import { events } from "../api/index.js";
import { pickerLabel } from "../lib/people.js";
import { additionalKinds, hasSpecialistRecipient } from "../lib/additional-work.js";

function SpecialistRecipient({ id, onChange, savedName, disabled }) {
  const [choices, setChoices] = useState(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (disabled) return;
    let active = true;
    events.schedulingStaff({ recipients: true }).then(rows => {
      if (active) setChoices({ rows });
    }).catch(error => {
      if (active) setChoices({ error: error.message });
    });
    return () => { active = false; };
  }, [disabled, retry]);
  const rows = choices?.rows || [];
  const fallback = id && !rows.some(row => row.id === id);
  return (
    <div className="field">
      <label className="field">
        <span className="field-label">Отримувач-фахівець</span>
        <select className="select" value={id} disabled={disabled || !choices?.rows} onChange={e => onChange(e.target.value)}>
          <option value="">{!disabled && !choices ? "Завантаження…" : "Не вказано"}</option>
          {fallback && <option value={id}>{savedName || "Раніше обраний фахівець"}</option>}
          {rows.map(x => <option key={x.id} value={x.id}>{pickerLabel(x)}</option>)}
        </select>
      </label>
      {choices?.error && !disabled && <p className="hint" role="alert">{choices.error} <button type="button" className="text-btn" onClick={() => {setChoices(null); setRetry(n => n + 1);}}>Повторити</button></p>}
    </div>
  );
}

export default function AdditionalWorkFields({
  extra, onExtra, recipient, onRecipient, event, saving, readOnly,
  reason, onReason, count, onCount, onEdit, onCancel, onCorrect, changed,
}) {
  const editing = reason !== null;
  const disabled = saving || (readOnly && !editing);
  const completed = event?.status === "completed";
  const first = useRef(null);
  const edit = useRef(null);
  const wasEditing = useRef(false);
  useEffect(() => {
    if (editing) first.current?.focus();
    else if (wasEditing.current) edit.current?.focus();
    wasEditing.current = editing;
  }, [editing]);
  function selectKind(kind) {
    onExtra(kind ? { kind, source: extra?.source || "", minutes: extra?.minutes ?? "" } : null);
    if (!hasSpecialistRecipient(kind)) onRecipient("");
  }
  return (
    <section className="ef-block additional-work-fields" aria-label="Облік додаткової роботи">
      <div className="workspace-section-head">
        <h3 className="ef-block-label">Облік додаткової роботи</h3>
        {completed && !event.is_archived && !editing && <button type="button" ref={edit} className="btn ghost small" onClick={onEdit}>Уточнити облік</button>}
      </div>
      {readOnly && !editing ? (
        <dl className="additional-work-summary">
          <div><dt>Вид додаткової роботи</dt><dd>{additionalKinds[extra?.kind] || "Не уточнено"}</dd></div>
          {extra?.kind && <>
            <div><dt>Підстава або документ обліку</dt><dd>{extra.source}</dd></div>
            <div><dt>Фактична тривалість</dt><dd>{extra.minutes != null ? extra.minutes + " хв" : "Не вказано"}</dd></div>
            {hasSpecialistRecipient(extra.kind) && <div><dt>Отримувач-фахівець</dt><dd>{event.specialist_recipient_name || (recipient ? "Раніше обраний фахівець" : "Не вказано")}</dd></div>}
          </>}
        </dl>
      ) : (
      <div className="additional-work-grid">
        <label className="field">
          <span className="field-label">Вид додаткової роботи</span>
          <select ref={first} className="select" value={extra?.kind || ""} disabled={disabled} onChange={e => selectKind(e.target.value)}>
            <option value="">Не уточнено</option>
            {Object.entries(additionalKinds).map(([v, n]) => <option key={v} value={v}>{n}</option>)}
          </select>
        </label>
        {extra?.kind && <>
          <label className="field">
            <span className="field-label">Підстава або документ обліку <span aria-hidden="true" className="req">*</span></span>
            <input className="input" aria-required="true" maxLength={300} value={extra.source || ""} disabled={disabled}
              onChange={e => onExtra({ ...extra, source: e.target.value })} />
          </label>
          <label className="field">
            <span className="field-label">Фактична тривалість, хв</span>
            <input className="input additional-number" type="number" min="0" max="1440"
              value={extra.minutes ?? ""} disabled={disabled} onChange={e => onExtra({ ...extra, minutes: e.target.value })} />
          </label>
          {hasSpecialistRecipient(extra.kind) && <SpecialistRecipient id={recipient} onChange={onRecipient}
            savedName={event?.specialist_recipient_id === recipient ? event.specialist_recipient_name : ""} disabled={disabled} />}
        </>}
        {editing && <label className="field">
          <span className="field-label">Фактично присутні</span>
          <input className="input additional-number" type="number" min="0" value={count} disabled={saving} onChange={e => onCount(e.target.value)} />
        </label>}
      </div>
      )}
      {completed && !editing && <div className="additional-outcome">
        <strong>Результат заходу</strong>
        <p>{event.result || "Результат не внесено."}</p>
        <p>Фактично присутні · {event.actual_count ?? "не вказано"}</p>
      </div>}
      {editing && <>
        <label className="field">
          <span className="field-label">Підстава уточнення</span>
          <input className="input" value={reason} disabled={saving} maxLength={300} onChange={e => onReason(e.target.value)} />
        </label>
        <div className="care-actions">
          <button type="button" className="btn ghost" onClick={onCancel} disabled={saving}>Скасувати уточнення</button>
          <button type="button" className="btn primary" onClick={onCorrect} disabled={saving || !changed || !reason.trim()}>Зберегти уточнення</button>
        </div>
      </>}
    </section>
  );
}
