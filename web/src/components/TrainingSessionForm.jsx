import { useEffect, useState } from "react";
import { training } from "../api/index.js";
import { SessionExtras, Materials } from "./TrainingExtras.jsx";
import AdaptiveDrawer from "./AdaptiveDrawer.jsx";
import ConfirmDialog from "./ConfirmDialog.jsx";
import UnsavedNavigationGuard from "./UnsavedNavigationGuard.jsx";
import { fmtDate } from "../lib/people.js";

const number = (v) => (v === "" || v === null ? null : Number(v));
function payload(d) {
  return {
    revision: d.revision,
    plan_id: d.plan_id || null,
    unit: d.unit,
    topic: d.topic,
    method: d.method,
    location: d.location,
    leader_name: d.leader_name,
    ...(d.leader_id !== undefined ? { leader_id: d.leader_id } : {}),
    unit_minutes: number(d.unit_minutes),
    planned_units: number(d.planned_units),
    actual_units: number(d.actual_units),
    attendance: d.attendance.map((p) => ({
      respondent_id: p.respondent_id,
      status: p.status,
      credited_units: number(p.credited_units),
      result: p.result || null,
    })),
  };
}
export default function TrainingSessionForm({
  eventId,
  onClose,
  onSaved,
  onOpenEvent,
}) {
  const [data, setData] = useState(null),
    [initial, setInitial] = useState(null),
    [plans, setPlans] = useState([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [discard, setDiscard] = useState(false),
    [saved, setSaved] = useState(false),
    [leaving, setLeaving] = useState(false),
    [retry, setRetry] = useState(0);
  const [materials, setMaterials] = useState(null);
  const dirty = !!data && JSON.stringify(payload(data)) !== initial;
  useEffect(() => {
    let active = true;
    training
      .detail(eventId)
      .then(async (d) => {
        const p = await training.plans(Number(d.date.slice(0, 4)));
        if (active) {
          setData(d);
          setInitial(JSON.stringify(payload(d)));
          setPlans(p);
          setError("");
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [eventId, retry]);
  useEffect(() => {
    if (leaving) onClose();
  }, [leaving, onClose]);
  const change = (key, value) => setData((d) => ({ ...d, [key]: value }));
  const updatePerson = (id, patch) =>
    setData((d) => ({
      ...d,
      attendance: d.attendance.map((p) =>
        p.respondent_id === id ? { ...p, ...patch } : p,
      ),
    }));
  const close = () => (dirty ? setDiscard(true) : onClose());
  async function save(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const d = await training.save(eventId, payload(data));
      setData(d);
      setInitial(JSON.stringify(payload(d)));
      setSaved(true);
      onSaved();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <AdaptiveDrawer title="Облік заняття ППсП" onClose={close} busy={busy}>
      <UnsavedNavigationGuard when={dirty && !leaving} />
      <form className="drawer-body training-session-form" onSubmit={save}>
        {error && (
          <p role="alert" className="ef-error">
            {error}{" "}
            {!data && (
              <button
                type="button"
                className="text-btn"
                onClick={() => setRetry((n) => n + 1)}
              >
                Повторити
              </button>
            )}
          </p>
        )}
        {!data && !error && <p role="status">Завантаження заняття…</p>}
        {data && (
          <>
            <div className="training-event-context">
              <strong>
                {fmtDate(data.date)}
                {data.start_time
                  ? ` · ${data.start_time.slice(0, 5)}${data.end_time ? `–${data.end_time.slice(0, 5)}` : ""}`
                  : ""}
              </strong>
              <button
                type="button"
                className="text-btn"
                disabled={dirty || busy}
                onClick={() => onOpenEvent(eventId)}
              >
                Відкрити захід →
              </button>
            </div>
            {data.plan_review && (
              <p className="qt-notice">
                Рік, тему або підрозділ заходу змінено. Перевірте прив’язку до
                річного плану.
              </p>
            )}
            {data.needs_update && (
              <p className="qt-notice">
                Дату заходу змінено. Перевірте дані й збережіть облік для нової
                дати.
              </p>
            )}
            <label className="field">
              <span className="field-label">Річний план</span>
              <select
                className="select"
                disabled={busy}
                aria-label="Річний план"
                value={data.plan_id || ""}
                onChange={(e) => {
                  const p = plans.find((p) => p.id === e.target.value);
                  setData((d) => ({
                    ...d,
                    plan_id: p?.id || null,
                    ...(p
                      ? {
                          unit: p.unit,
                          topic: p.topic,
                          unit_minutes: p.unit_minutes,
                        }
                      : {}),
                  }));
                }}
              >
                <option value="">Без прив’язки до річного плану</option>
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.unit} · {p.topic} · {p.planned_units} навч. год
                  </option>
                ))}
              </select>
            </label>
            {plans.find(
              (p) => p.id === data.plan_id && p.can_read_materials,
            ) && (
              <button
                type="button"
                className="text-btn"
                onClick={() =>
                  setMaterials(plans.find((p) => p.id === data.plan_id))
                }
              >
                Матеріали теми
              </button>
            )}
            {data.leaders?.length > 0 && (
              <label className="field">
                Хто проводить заняття
                <select
                  className="select"
                  value={data.leader_id || ""}
                  onChange={(e) => {
                    const leader = data.leaders.find(
                      (p) => p.id === e.target.value,
                    );
                    setData((d) => ({
                      ...d,
                      leader_id: leader?.id || null,
                      leader_name: leader?.name || d.leader_name,
                    }));
                  }}
                >
                  <option value="">Зазначити ім’я керівника</option>
                  {data.leader_id &&
                    !data.leaders.some((p) => p.id === data.leader_id) && (
                      <option value={data.leader_id}>{data.leader_name}</option>
                    )}
                  {data.leaders.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="training-session-fields">
              {[
                ["unit", "Підрозділ", 200, true],
                ["topic", "Тема заняття", 300, true],
                ["method", "Метод проведення", 200, false],
                ["location", "Місце проведення", 200, false],
                ["leader_name", "Керівник заняття", 200, true],
              ]
                .filter(([key]) => key !== "leader_name" || !data.leader_id)
                .map(([key, label, max, wide]) => (
                  <label
                    className={wide ? "field training-session-field-wide" : "field"}
                    key={key}
                  >
                    <span className="field-label">{label}</span>
                    <input
                      className="input"
                      required
                      disabled={
                        busy ||
                        (!!data.plan_id && ["unit", "topic"].includes(key))
                      }
                      maxLength={max}
                      value={data[key]}
                      onChange={(e) => change(key, e.target.value)}
                    />
                  </label>
                ))}
            </div>
            <div className="training-hours">
              <label className="field">
                <span className="field-label">План заняття, навч. год</span>
                <input
                  className="input"
                  type="number"
                  min="0.01"
                  max="100000"
                  step="0.01"
                  required
                  disabled={busy}
                  value={data.planned_units ?? ""}
                  onChange={(e) => change("planned_units", e.target.value)}
                />
              </label>
              <label className="field">
                <span className="field-label">
                  Фактично проведено, навч. год
                </span>
                <input
                  className="input"
                  type="number"
                  min="0"
                  max="100000"
                  step="0.01"
                  disabled={busy}
                  value={data.actual_units ?? ""}
                  onChange={(e) => change("actual_units", e.target.value)}
                />
              </label>
            </div>
            <details className="training-unit-details">
              <summary>Тривалість навчальної години</summary>
              <label className="field">
                <span className="field-label">Хвилин за програмою</span>
                <input
                  className="input"
                  type="number"
                  min="1"
                  max="1440"
                  step="1"
                  disabled={busy || !!data.plan_id}
                  value={data.unit_minutes ?? ""}
                  onChange={(e) => change("unit_minutes", e.target.value)}
                />
              </label>
              <p className="hint">
                Заповнюється за програмою підготовки. Години не розраховуються
                автоматично з інтервалу в календарі.
              </p>
            </details>
            {data.event_status !== "completed" && (
              <p className="qt-notice">
                Фактичні години потраплять у звіт після позначення заходу як
                виконаного.
              </p>
            )}
            <div className="workspace-section-head">
              <h3>Участь і результати</h3>
              <span className="hint">
                {data.attendance.length} осіб у списку
              </span>
            </div>
            {!data.attendance.length ? (
              <p className="hint">
                Поіменного списку немає. Додайте учасників у заході, щоб вести
                індивідуальний облік. Вказана загальна кількість людей не
                створює індивідуальних результатів.
              </p>
            ) : (
              data.attendance.map((p) => (
                <section key={p.respondent_id} className="training-person">
                  <strong>{p.name}</strong>
                  {p.rank && <small>{p.rank}</small>}
                  <div className="training-hours">
                    <label className="field">
                      <span className="field-label">Участь</span>
                      <select
                        className="select"
                        disabled={busy}
                        aria-label={"Участь — " + p.name}
                        value={p.status}
                        onChange={(e) =>
                          updatePerson(p.respondent_id, {
                            status: e.target.value,
                            ...(e.target.value !== "present"
                              ? { credited_units: null }
                              : {}),
                          })
                        }
                      >
                        <option value="planned">Ще не відмічено</option>
                        <option value="present">Присутній / присутня</option>
                        <option value="absent">Відсутній / відсутня</option>
                      </select>
                    </label>
                    <label className="field">
                      <span className="field-label">Зараховано, навч. год</span>
                      <input
                        className="input"
                        type="number"
                        min="0"
                        max={data.actual_units ?? 100000}
                        step="0.01"
                        aria-label={"Зараховано годин — " + p.name}
                        value={p.credited_units ?? ""}
                        disabled={busy || p.status !== "present"}
                        onChange={(e) =>
                          updatePerson(p.respondent_id, {
                            credited_units: e.target.value,
                          })
                        }
                      />
                    </label>
                  </div>
                  <label className="field">
                    <span className="field-label">
                      Індивідуальний результат
                    </span>
                    <textarea
                      className="textarea"
                      rows={2}
                      maxLength={1500}
                      disabled={busy}
                      value={p.result || ""}
                      onChange={(e) =>
                        updatePerson(p.respondent_id, {
                          result: e.target.value,
                        })
                      }
                    />
                  </label>
                </section>
              ))
            )}
            <div className="workspace-form-footer">
              {saved && !dirty && (
                <span className="hint" role="status">
                  Облік збережено
                </span>
              )}
              <button
                type="button"
                className="btn ghost"
                disabled={busy}
                onClick={close}
              >
                Закрити
              </button>
              <button
                className="btn primary"
                disabled={busy || (!dirty && data.recorded)}
              >
                {busy ? "Зберігаємо…" : "Зберегти облік"}
              </button>
            </div>
          </>
        )}
      </form>
      {data && <SessionExtras session={data} />}
      {materials && (
        <Materials plan={materials} onClose={() => setMaterials(null)} />
      )}
      {discard && (
        <ConfirmDialog
          title="Закрити без збереження?"
          message="Зміни участі та результатів ще не збережено."
          confirmText="Закрити"
          onCancel={() => setDiscard(false)}
          onConfirm={() => {
            setDiscard(false);
            setLeaving(true);
          }}
        />
      )}
    </AdaptiveDrawer>
  );
}
