import { useState, useEffect, useCallback } from "react";
import { assignments as assignmentsApi, users } from "../api/index.js";
import { ASSIGNMENT_SCOPES } from "../data.js";
import { fmtDate, shortName } from "../lib/people.js";
import DateField from "./DateField.jsx";

function todayIso() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
}

function scopeLabels(scopes) {
  return (scopes || [])
    .map((s) => ASSIGNMENT_SCOPES.find((x) => x.value === s)?.label || s)
    .join(", ");
}

/**
 * Закріплення психолога за респондентом.
 * Інструкція: відмітку робить керівництво підрозділу (рівень доступу 1),
 * із зазначенням строку та напрямів заходів. Психолог лише переглядає.
 */
export default function AssignmentBlock({ respondentId, currentUser }) {
  const isHead = currentUser?.role === "admin";

  const [list, setList] = useState(null);
  const [psychologists, setPsychologists] = useState([]);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [psychologistId, setPsychologistId] = useState("");
  const [startDate, setStartDate] = useState(todayIso());
  const [endDate, setEndDate] = useState("");
  const [scopes, setScopes] = useState(["ppv"]);
  const [reason, setReason] = useState("");

  const load = useCallback(() => {
    assignmentsApi
      .list({ respondent_id: respondentId })
      .then((res) => setList(res || []))
      .catch((err) => setError(err.message));
  }, [respondentId]);

  useEffect(() => {
    const t = window.setTimeout(load, 0);
    return () => window.clearTimeout(t);
  }, [load]);

  useEffect(() => {
    if (!isHead) return;
    users
      .list({ role: "psychologist", page_size: 100 })
      .then((res) => setPsychologists(res.items || []))
      .catch(() => setPsychologists([]));
  }, [isHead]);

  const active = (list || []).find((a) => a.is_active);
  const history = (list || []).filter((a) => !a.is_active);

  function toggleScope(value) {
    setScopes((prev) =>
      prev.includes(value) ? prev.filter((s) => s !== value) : [...prev, value],
    );
  }

  async function save() {
    if (!psychologistId) {
      setError("Оберіть психолога");
      return;
    }
    if (scopes.length === 0) {
      setError("Оберіть хоча б один напрям");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await assignmentsApi.create({
        respondent_id: respondentId,
        psychologist_id: psychologistId,
        start_date: startDate,
        end_date: endDate || null,
        scopes,
        reason: reason.trim() || null,
      });
      setOpen(false);
      setReason("");
      setPsychologistId("");
      load();
      window.__dossierReload?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="ef-block">
      <div
        className="ef-block-label"
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <span>Закріплений психолог</span>
        {isHead && !open && (
          <button className="text-btn" onClick={() => setOpen(true)}>
            {active ? "Змінити закріплення" : "＋ Закріпити"}
          </button>
        )}
      </div>

      {error && <div className="ef-error">{error}</div>}
      {list === null && <div className="hint">Завантаження…</div>}

      {list !== null && !active && !open && (
        <div className="hint">
          Психолога не закріплено.{" "}
          {isHead
            ? "Закріплення визначає керівництво підрозділу."
            : "Закріплення визначає керівництво підрозділу психологічного забезпечення."}
        </div>
      )}

      {active && (
        <div style={{ fontSize: 13, lineHeight: 1.6 }}>
          <b>{shortName(active.psychologist)}</b>
          {" · "}
          <span style={{ color: "var(--text-faint)" }}>
            з {fmtDate(active.start_date)}
            {active.end_date
              ? ` по ${fmtDate(active.end_date)}`
              : ", безстроково"}
          </span>
          <div style={{ color: "var(--text-faint)" }}>
            Напрями: {scopeLabels(active.scopes)}
            {active.assigned_by && (
              <> · відмітку зробив {shortName(active.assigned_by)}</>
            )}
          </div>
          {active.reason && (
            <div style={{ color: "var(--text-faint)" }}>{active.reason}</div>
          )}
        </div>
      )}

      {history.length > 0 && (
        <details style={{ marginTop: 8 }}>
          <summary
            style={{
              cursor: "pointer",
              fontSize: 12,
              color: "var(--text-faint)",
            }}
          >
            Попередні закріплення ({history.length})
          </summary>
          <ul
            style={{
              listStyle: "none",
              margin: "6px 0 0",
              padding: 0,
              display: "flex",
              flexDirection: "column",
              gap: 5,
            }}
          >
            {history.map((a) => (
              <li
                key={a.id}
                style={{
                  fontSize: 12,
                  color: "var(--text-faint)",
                  borderLeft: "2px solid var(--line, #E8E4DC)",
                  paddingLeft: 10,
                }}
              >
                {shortName(a.psychologist)} · з {fmtDate(a.start_date)}
                {a.end_date ? ` по ${fmtDate(a.end_date)}` : ""} ·{" "}
                {scopeLabels(a.scopes)}
                {a.reason && <div>{a.reason}</div>}
              </li>
            ))}
          </ul>
        </details>
      )}

      {isHead && open && (
        <div
          style={{
            marginTop: 10,
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <label className="field">
            <span className="field-label">
              Психолог <span className="req">*</span>
            </span>
            <select
              className="select"
              value={psychologistId}
              onChange={(e) => setPsychologistId(e.target.value)}
            >
              <option value="">— Оберіть психолога —</option>
              {psychologists.map((p) => (
                <option key={p.id} value={p.id}>
                  {shortName(p)}
                  {p.military_rank ? `, ${p.military_rank}` : ""}
                </option>
              ))}
            </select>
          </label>

          <div
            style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}
          >
            <label className="field">
              <span className="field-label">
                Строк з <span className="req">*</span>
              </span>
              <DateField value={startDate} onChange={(v) => setStartDate(v)} />
            </label>
            <label className="field">
              <span className="field-label">Строк по</span>
              <DateField value={endDate} onChange={(v) => setEndDate(v)} />
            </label>
          </div>

          <div className="field">
            <span className="field-label">
              Для яких заходів <span className="req">*</span>
            </span>
            <div
              style={{
                display: "flex",
                gap: 14,
                flexWrap: "wrap",
                marginTop: 4,
              }}
            >
              {ASSIGNMENT_SCOPES.map((s) => (
                <label
                  key={s.value}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    fontSize: 13,
                    cursor: "pointer",
                  }}
                  title={s.full}
                >
                  <input
                    type="checkbox"
                    checked={scopes.includes(s.value)}
                    onChange={() => toggleScope(s.value)}
                  />
                  {s.label}
                </label>
              ))}
            </div>
          </div>

          <label className="field">
            <span className="field-label">Підстава / причина зміни</span>
            <textarea
              className="textarea"
              rows={2}
              maxLength={1000}
              placeholder="Напр.: заміна за зверненням військовослужбовця…"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>

          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button
              className="btn ghost small"
              onClick={() => {
                setOpen(false);
                setError(null);
              }}
              disabled={saving}
            >
              Скасувати
            </button>
            <button
              className="btn primary small"
              onClick={save}
              disabled={saving}
            >
              {saving ? "…" : "Закріпити"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
