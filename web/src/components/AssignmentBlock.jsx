import { GuideSlot } from "../help/Guidance.jsx";
import { useGuidance } from "../help/guidance-context.js";
import { GuideTrigger } from "../help/Guide.jsx";
import { Temporal } from "temporal-polyfill";
import { useState, useEffect, useCallback, useRef } from "react";
import { assignments as assignmentsApi } from "../api/index.js";
import { ASSIGNMENT_SCOPES } from "../data.js";
import { fmtDate, shortName } from "../lib/people.js";
import { kyivDateTime } from "../lib/dates.js";
import DateField from "./DateField.jsx";

function todayIso() {
  return kyivDateTime(new Date().toISOString()).slice(0, 10);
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
export default function AssignmentBlock({ respondentId, currentUser, workTabScope, returnLabel = "Супровід", returnTarget = "person.work" }) {
  const goal = useGuidance()?.run?.goal.id;
  const needsCare = goal !== "test";
  const [list, setList] = useState(null);
  const [psychologists, setPsychologists] = useState([]);
  const [error, setError] = useState(null);
  const [listError, setListError] = useState("");
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [ending, setEnding] = useState(null);
  const [endBasis, setEndBasis] = useState("");
  const [notice, setNotice] = useState("");
  const launch = useRef(null);
  const dates = useRef(null);

  const [psychologistId, setPsychologistId] = useState("");
  const [startDate, setStartDate] = useState(todayIso());
  const [endDate, setEndDate] = useState("");
  const [scopes, setScopes] = useState(["ppv"]);
  const [reason, setReason] = useState("");

  const pendingRequest = useRef(null);
  const [refresh, setRefresh] = useState(0);
  const load = useCallback(() => {
    setList(null);
    setListError("");
    setRefresh((n) => n + 1);
  }, []);
  useEffect(() => {
    let live = true;
    Promise.allSettled([
      assignmentsApi.list({ respondent_id: respondentId }),
      assignmentsApi.options(respondentId),
    ]).then(([records, options]) => {
      if (!live) return;
      setList(records.status === "fulfilled" ? records.value : null);
      setPsychologists(options.status === "fulfilled" ? options.value : []);
      setListError(records.status === "rejected" ? records.reason.message : "");
    });
    return () => { live = false; };
  }, [respondentId, currentUser?.id, refresh]);
  const isHead = psychologists.length > 0;
  const today = todayIso();
  const active = (list || []).filter(a => a.is_active && a.start_date <= today && (!a.end_date || today <= a.end_date));
  const future = (list || []).filter(a => a.is_active && a.start_date > today);
  const history = (list || []).filter(a => !a.is_active || (a.end_date && a.end_date < today));

  const matching = (a) => !needsCare || a.scopes.includes("pss");
  const own = (a) => a.psychologist_id === currentUser?.id || a.psychologist?.id === currentUser?.id;
  const current = active.some(a => own(a) && matching(a));
  const scheduled = future.some(a => own(a) && matching(a));
  const direction = needsCare ? "Для цієї роботи потрібне чинне закріплення за напрямом ПсС." :
    "Для тестування потрібне чинне закріплення.";
  const returnMessage = `Поверніться до «${returnLabel}» у цій картці, щоб перевірити доступні дії.`;
  const accessAction = listError ? "Не вдалося перевірити закріплення. Натисніть «Спробувати ще раз»."
    : list === null ? "Завантажуємо закріплення…"
    : current ? returnMessage
    : scheduled ? "Звірте дату початку в рядку «Заплановано»."
    : isHead ? `${direction} За потреби оформіть закріплення для цієї картки.`
    : `${direction} Уточніть строк і напрям в уповноваженого керівника. Якщо закріплень ще немає, зверніться до керівника Центру.`;
  const ambientAction = listError || list === null ? accessAction
    : isHead && !active.length && !future.length ? "За потреби оформіть закріплення для цієї картки."
    : "Звірте психолога, строк і напрями закріплення. Якщо потрібного доступу немає, зверніться до уповноваженого керівника.";

  function toggleScope(value) {
    setScopes((prev) =>
      prev.includes(value) ? prev.filter((s) => s !== value) : [...prev, value],
    );
  }

  const affected = (list || []).filter(a =>
    a.is_active && (!a.end_date || a.end_date >= startDate) &&
    (!endDate || a.start_date <= endDate) && a.scopes.some(s => scopes.includes(s))
  );

  const selectedPsychologist = psychologists.find(person => person.id === psychologistId);

  function startEditing() {
    setStartDate(active.length ? Temporal.PlainDate.from(today).add({ days: 1 }).toString() : today);
    setEndDate("");
    setPsychologistId("");
    setScopes(["ppv"]);
    setReason("");
    setError(null);
    setNotice("");
    setEnding(null);
    setOpen(true);
  }

  function closeForm() {
    setOpen(false);
    setEnding(null);
    setError(null);
    requestAnimationFrame(() => launch.current?.focus());
  }

  function saved(message) {
    closeForm();
    setNotice(message);
    load();
    window.__dossierReload?.();
  }

  async function endPeriod() {
    if (!endBasis.trim()) {
      setError("Вкажіть підставу");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await assignmentsApi.update(ending.id, {
        is_active: false, reason: endBasis.trim(), expected_revision: ending.revision,
      });
      saved(ending.start_date > today ? "Заплановане закріплення скасовано" : "Закріплення завершено");
    } catch (err) {
      setError(err.message);
      load();
    } finally {
      setSaving(false);
    }
  }

  async function save() {
    const invalidDate = dates.current?.querySelector("input:invalid");
    if (invalidDate && !invalidDate.reportValidity()) return;
    if (!psychologistId) {
      setError("Оберіть психолога");
      return;
    }
    if (scopes.length === 0) {
      setError("Оберіть хоча б один напрям");
      return;
    }
    if (!startDate || (endDate && endDate < startDate)) {
      setError("Перевірте дати закріплення");
      return;
    }
    if (affected.length && !reason.trim()) {
      setError("Вкажіть підставу зміни");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const expected = Object.fromEntries(affected.map(a => [a.id, a.revision]));
      const payload = {
        expected,
        respondent_id: respondentId,
        psychologist_id: psychologistId,
        start_date: startDate,
        end_date: endDate || null,
        scopes,
        reason: reason.trim() || null,
      };
      const signature = JSON.stringify(payload);
      if (pendingRequest.current?.signature !== signature)
        pendingRequest.current = { signature, id: crypto.randomUUID() };
      await assignmentsApi.create({ ...payload, request_id: pendingRequest.current.id });
      pendingRequest.current = null;
      saved("Закріплення збережено");
    } catch (err) {
      setError(err.message);
      load();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="ef-block assignment-block">
      <GuideSlot ambient goals="visit plan adapt test" number={null} priority={20} person={respondentId}
        record="person" recordId={respondentId} bindRecord detailsTopic="people" capabilities={{ assignmentWrite: isHead }}
        target={listError ? "assignment.retry" : goal && current && workTabScope ? returnTarget
          : list && isHead && !open && !ending && (goal ? !current && !scheduled : !active.length && !future.length) ? "assignment.write" : undefined}
        targetScope={!listError && current ? workTabScope : undefined}
        action={open || ending ? "Заповніть поля відкритої форми закріплення." : goal ? accessAction : ambientAction}
        expected={goal && list && !current && !open && !ending ? `Після оформлення поверніться до «${returnLabel}» у цій картці. Зараз можна завершити настанову.` : undefined} />
      <div
        className="ef-block-label"
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <span>Закріплений психолог</span>
        <GuideTrigger topic="people" capabilities={{ assignmentWrite: isHead }} />
        {isHead && !open && !ending && (
          <button className="text-btn" data-guide="assignment.write" ref={launch} onClick={startEditing}>
            {active.length ? "Змінити закріплення" : "＋ Закріпити"}
          </button>
        )}
      </div>

      {notice && <div role="status" className="hint">{notice}</div>}
      {error && !open && !ending && <div role="alert" className="ef-error">{error}</div>}
      {listError && <div role="alert" className="ef-error">
        {listError} <button type="button" className="text-btn" data-guide="assignment.retry" onClick={load}>Спробувати ще раз</button>
      </div>}
      {list === null && !listError && <div className="hint">Завантаження…</div>}

      {list !== null && !active.length && !open && (
        <div className="hint">
          Немає доступних чинних закріплень.
        </div>
      )}

      {[...active, ...future].map((entry) => (
        <div className="assignment-period" key={entry.id}>
          <div className="assignment-period-heading">
            <strong>{shortName(entry.psychologist)}</strong>
            <span>{entry.start_date > today ? "Заплановано" : "Чинне"}</span>
          </div>
          <div>{scopeLabels(entry.scopes)} · з {fmtDate(entry.start_date)}{entry.end_date ? ` до ${fmtDate(entry.end_date)}` : ", безстроково"}</div>
          {entry.assigned_by && <small>Закріплення оформив(-ла) {shortName(entry.assigned_by)}</small>}
          {entry.reason && <div>{entry.reason}</div>}
          {isHead && !open && !ending && <button className="text-btn period-action" onClick={() => {
            setEnding(entry); setEndBasis(""); setNotice(""); setError(null);
          }}>{entry.start_date > today ? "Скасувати заплановане" : "Завершити закріплення"}</button>}
        </div>
      ))}
      {ending && <div className="assignment-actions">
        <strong>{ending.start_date > today ? "Скасувати майбутнє закріплення" : "Завершити чинне закріплення"}</strong>
        <span>{shortName(ending.psychologist)} · {scopeLabels(ending.scopes)}</span>
        <label className="field"><span className="field-label">Підстава</span>
          <textarea className="textarea" rows={2} maxLength={1000} value={endBasis} onChange={e => setEndBasis(e.target.value)} />
        </label>
        {error && <div role="alert" className="ef-error">{error}</div>}
        <div className="assignment-buttons">
          <button type="button" className="btn ghost small" onClick={closeForm} disabled={saving}>Назад</button>
          <button type="button" className="btn primary small" onClick={endPeriod} disabled={saving}>Підтвердити</button>
        </div>
      </div>}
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
                {a.is_active ? "Завершено" : "Припинено"} · {shortName(a.psychologist)} · з {fmtDate(a.start_date)}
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
            ref={dates}
            style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}
          >
            <label className="field">
              <span className="field-label">
                Строк з <span className="req">*</span>
              </span>
              <DateField required aria-label="Строк з" value={startDate} onChange={(v) => setStartDate(v)} />
            </label>
            <label className="field">
              <span className="field-label">Строк по</span>
              <DateField min={startDate || undefined} aria-label="Строк по" value={endDate} onChange={(v) => setEndDate(v)} />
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
            <span className="field-label">Підстава зміни</span>
            <textarea
              className="textarea"
              rows={2}
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>

          {affected.length > 0 && startDate && <div className="assignment-preview" aria-live="polite">
            <strong>Зміни з {fmtDate(startDate)}</strong>
            {affected.map(a => <span key={a.id}>{scopeLabels(a.scopes.filter(s => scopes.includes(s)))} · {shortName(a.psychologist)} → {selectedPsychologist ? shortName(selectedPsychologist) : "оберіть психолога"}</span>)}
          </div>}
          {error && <div role="alert" className="ef-error">{error}</div>}
          <div className="assignment-buttons">
            <button
              className="btn ghost small"
              onClick={closeForm}
              disabled={saving}
            >
              Скасувати
            </button>
            <button
              className="btn primary small"
              onClick={save}
              disabled={saving}
            >
              {saving ? "Збереження…" : "Зберегти закріплення"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
