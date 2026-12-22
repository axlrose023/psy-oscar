import { useGuidanceAction } from "../help/guidance-context.js";
import { GuideSlot } from "../help/Guidance.jsx";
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
    ...(d.session_kind !== undefined && {
      session_kind: d.session_kind || null,
    }),
    ...(d.civilian_count !== undefined && {
      civilian_count: number(d.civilian_count),
    }),
    attendance: d.attendance.map((p) => ({
      respondent_id: p.respondent_id,
      status: p.status,
      credited_units: number(p.credited_units),
      result: p.result || null,
    })),
  };
}
export default function TrainingSessionForm({
  unitListId,
  eventId,
  onClose,
  closeLabel = "Закрити",
  onSaved,
  onOpenEvent,
}) {
  const [data, setData] = useState(null),
    [initial, setInitial] = useState(null),
    [plans, setPlans] = useState([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [discard, setDiscard] = useState(null),
    [conflict, setConflict] = useState(false),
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
          setConflict(false);
          setSaved(false);
          setError("");
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => { if (active) setBusy(false); });
    return () => {
      active = false;
    };
  }, [eventId, retry]);
  useEffect(() => {
    if (leaving) onClose();
  }, [leaving, onClose]);
  const readOnly = data?.can_write === false || data?.event_status === "cancelled";
  const locked = busy || readOnly;
  const previousPlan = !!data?.plan_id && !plans.some(plan => plan.id === data.plan_id);
  const change = (key, value) => setData((d) => ({ ...d, [key]: value }));
  const updatePerson = (id, patch) =>
    setData((d) => ({
      ...d,
      attendance: d.attendance.map((p) =>
        p.respondent_id === id ? { ...p, ...patch } : p,
      ),
    }));
  const close = () => (dirty ? setDiscard("close") : onClose());
  function reload() {
    setRetry(n => n + 1);
    setBusy(true);
  }
  const guidanceAction = useGuidanceAction();
  async function save(e) {
    const confirm = guidanceAction("training.save");
    e.preventDefault();
    if (locked || previousPlan) return;
    setBusy(true);
    setError("");
    try {
      const d = await training.save(eventId, payload(data));
      confirm({ event: eventId });
      setData(d);
      setInitial(JSON.stringify(payload(d)));
      setSaved(true);
      onSaved();
    } catch (e) {
      setConflict(e.status === 409 && /змінено|[Оо]новіть/.test(e.message));
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <AdaptiveDrawer title="Облік заняття ППсП" guideTopic="training" guideCapabilities={{ trainingWrite: Boolean(data && !readOnly && data.event_status !== "completed") }} onClose={close} busy={busy}>
      <UnsavedNavigationGuard when={dirty && !leaving} />
      <form className="drawer-body training-session-form" onSubmit={save}>
        <GuideSlot ambient goals="training" number={3} record="event" recordId={eventId} bindRecord enabled={!!data}
          action={data?.event_status === "completed" || readOnly ? "Перегляньте раніше внесений облік."
            : data?.recorded && !dirty && !data.needs_update ? "Облік збережено. Якщо заняття проведено, виберіть «До завершення заняття»."
              : "Заповніть «Метод проведення», «Місце проведення» й «План заняття», відмітьте участь. Натисніть «Зберегти облік»."} />
        {error && (
          <p role="alert" className="ef-error">
            {error}{" "}
            {conflict && <button type="button" className="text-btn" disabled={busy} onClick={() => dirty ? setDiscard("reload") : reload()}>Завантажити чинний облік</button>}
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
                {data.recorded && !readOnly && data.event_status !== "completed" ? "До завершення заняття →" : "Відкрити захід →"}
              </button>
            </div>
            {readOnly && <p className="qt-notice">Облік доступний для перегляду.</p>}
            {data.plan_review && (
              <p className="qt-notice">
                Перевірте прив’язку до річного плану. Оберіть тему на рік заняття або «Без прив’язки до річного плану».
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
                disabled={locked}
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
                {previousPlan && <option value={data.plan_id} disabled>Попередній річний план · {data.topic}</option>}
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
                  disabled={locked}
                  value={data.leader_id || ""}
                  onChange={(e) => {
                    const leader = data.leaders.find(
                      (p) => p.id === e.target.value,
                    );
                    setData((d) => ({
                      ...d,
                      leader_id: leader?.id || null,
                      leader_name: leader?.name || "",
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
                    className={
                      wide ? "field training-session-field-wide" : "field"
                    }
                    key={key}
                  >
                    <span className="field-label">{label}{!(data.plan_id && ["unit", "topic"].includes(key)) && <span className="req" aria-hidden="true"> *</span>}</span>
                    <input
                      className="input"
                      required
                      disabled={
                        locked ||
                        (!!data.plan_id && ["unit", "topic"].includes(key))
                      }
                      list={key === "unit" ? unitListId : undefined}
                      maxLength={max}
                      value={data[key]}
                      onChange={(e) => change(key, e.target.value)}
                    />
                  </label>
                ))}
            </div>
            <div className="training-hours">
              <label className="field">
                <span className="field-label">План заняття, навч. год <span className="req" aria-hidden="true">*</span></span>
                <input
                  className="input"
                  type="number"
                  min="0.01"
                  max="100000"
                  step="0.01"
                  required
                  disabled={locked}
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
                  disabled={locked}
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
                  disabled={locked || !!data.plan_id}
                  value={data.unit_minutes ?? ""}
                  onChange={(e) => change("unit_minutes", e.target.value)}
                />
              </label>
              <p className="hint">
                Заповнюється за програмою підготовки. Години не розраховуються
                автоматично з інтервалу в календарі.
              </p>
            </details>
            {!readOnly && data.event_status !== "completed" && (
              <p className="qt-notice">
                Фактичні години потраплять у звіт після позначення заходу як
                виконаного.
              </p>
            )}
            <div className="workspace-section-head">
              <h3>Участь і результати</h3>
              <span className="hint">
                Осіб у списку · {data.attendance.length}
              </span>
            </div>
            <label className="field">
              <span className="field-label">Вид підготовки</span>
              <select
                className="select"
                value={data.session_kind || ""}
                disabled={locked}
                onChange={(e) => change("session_kind", e.target.value)}
              >
                <option value="">Не уточнено</option>
                <option value="training">Тренінг</option>
                <option value="lesson">Заняття</option>
                <option value="other">Інший захід підготовки</option>
              </select>
            </label>
            <label className="field">
              <span className="field-label">
                Цивільні учасники поза іменним списком, осіб
              </span>
              <input
                className="input compact-number"
                type="number"
                min="0"
                max="100000"
                disabled={locked}
                value={data.civilian_count ?? ""}
                onChange={(e) => change("civilian_count", e.target.value)}
              />
            </label>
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
                        disabled={locked}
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
                        disabled={locked || p.status !== "present"}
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
                      disabled={locked}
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
                {closeLabel}
              </button>
              {!readOnly && <button
                className="btn primary"
                disabled={busy || previousPlan || (!dirty && data.recorded && !data.needs_update)}
              >
                {busy ? "Зберігаємо…" : "Зберегти облік"}
              </button>}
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
          title={discard === "reload" ? "Завантажити чинний облік?" : "Закрити без збереження?"}
          message="Зміни участі та результатів ще не збережено."
          confirmText={discard === "reload" ? "Відкинути зміни й оновити" : "Закрити"}
          onCancel={() => setDiscard(false)}
          onConfirm={() => {
            setDiscard(false);
            if (discard === "reload") reload();
            else setLeaving(true);
          }}
        />
      )}
    </AdaptiveDrawer>
  );
}
