import { useEffect, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { care, careCertificates } from "../api/index.js";
import CareCertificates from "../components/CareCertificates.jsx";
import { AppointmentForm } from "../components/CareHistory.jsx";
import UnsavedNavigationGuard from "../components/UnsavedNavigationGuard.jsx";
import { StatusBadge } from "../components/StatusBadge.jsx";
import { fmtDate, todayLocal } from "../lib/people.js";
import { downloadBase64 } from "../lib/downloads.js";
import { safeReturn } from "../lib/clinical-workflow.jsx";

const services = {
  consultation: "Консультаційна бесіда",
  express: "Експрес-діагностика",
  assessment: "Поглиблене психологічне обстеження",
};
const bases = {
  "": "Не вказано",
  self: "Самозвернення",
  referral: "Направлення керівника",
  psychologist: "Ініціатива психолога",
};
const fields = {
  observation: "Спостереження",
  intervention: "Надана допомога",
  circumstances: "Обставини звернення",
  conclusion: "Висновок",
  recommendation: "Рекомендації",
  homework: "Завдання до наступної зустрічі",
};
const emptyPlan = () => ({
  request: "",
  goals: "",
  indicators: "",
  consent: "given",
  consent_date: todayLocal(),
  coordination: "",
  video_consent: false,
  additional_specialist: "",
  outcome: "",
  state: "active",
});
function ListOptions({ items }) {
  return Object.entries(items).map(([key, label]) => (
    <option key={key} value={key}>
      {label}
    </option>
  ));
}
function Note({ label, value, onChange, disabled, required }) {
  return (
    <label>
      {label}
      <textarea
        className="input"
        rows="2"
        maxLength={5000}
        value={value || ""}
        disabled={disabled}
        required={required}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

function CareChangeLog({ id }) {
  const [page, setPage] = useState(null),
    [offset, setOffset] = useState(0),
    [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    care
      .changes(id, offset)
      .then((r) => {
        if (live) setPage(r);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [id, offset]);
  return (
    <div className="care-stack">
      {error && <p role="alert">{error}</p>}
      {page?.items.map((r) => (
        <p key={r.kind + r.revision}>
          {fmtDate(r.at)} · {r.author} · {r.reason} (ред. {r.revision})
        </p>
      ))}
      {page?.items.length === 0 && <p>Змін поки немає.</p>}
      {(offset > 0 || page?.more) && (
        <div className="care-actions">
          <button disabled={!offset} onClick={() => setOffset(offset - 20)}>
            Назад
          </button>
          <button disabled={!page?.more} onClick={() => setOffset(offset + 20)}>
            Далі
          </button>
        </div>
      )}
    </div>
  );
}
function CareEditor({ initial, user, onOpenEvent }) {
  const [showHistory, setShowHistory] = useState(false);
  const navigate = useNavigate(),
    location = useLocation();
  const [v, setV] = useState(initial),
    [notes, setNotes] = useState(initial.notes),
    [plan, setPlan] = useState(initial.plan?.notes || emptyPlan),
    [planOpen, setPlanOpen] = useState(!!initial.plan);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [follow, setFollow] = useState(false),
    [correct, setCorrect] = useState(false),
    [reason, setReason] = useState("");
  const [stale, setStale] = useState(null);
  const [planChanged, setPlanChanged] = useState(false);
  const dirty = JSON.stringify(notes) !== JSON.stringify(v.notes);
  const closed = !v.can_write || v.archived || v.status === "cancelled";
  const readOnly = closed || (v.status === "completed" && !correct);
  const planLocked = closed || (!!v.plan && v.plan.notes.state !== "active");
  function set(k, val) {
    setNotes((n) => ({ ...n, [k]: val }));
    setMessage("");
  }
  function setP(k, val) {
    setPlan((n) => ({ ...n, [k]: val }));
    setPlanChanged(true);
    setMessage("");
  }
  function back() {
    if (location.state?.fromEvent) {
      navigate(-1);
      onOpenEvent(v.event_id);
    } else {
      navigate(
        safeReturn(
          location.state?.returnTo,
          `/respondents/${v.respondent_id}?section=care`,
        ),
        { state: location.state?.returnState },
      );
    }
  }
  async function act(fn) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await fn();
    } catch (e) {
      setError(e.message);
      if (e.status === 409)
        try {
          setStale(await care.visit(v.event_id));
        } catch {
          /* Keep the local draft. */
        }
    } finally {
      setBusy(false);
    }
  }
  function submitVisit(e) {
    e.preventDefault();
    const complete = e.nativeEvent.submitter?.value === "complete";
    act(async () => {
      const r = await care.save(v.event_id, {
        revision: v.revision,
        notes,
        complete,
        correction: reason,
      });
      setNotes(r.notes);
      setV((old) => ({ ...old, ...r }));
      setReason("");
      setCorrect(false);
      setStale(null);
      setMessage(complete ? "Прийом завершено" : "Запис збережено");
    });
  }
  function submitPlan(e) {
    e.preventDefault();
    act(async () => {
      const p = await care.plan(v.event_id, {
        revision: v.plan?.revision || 0,
        notes: plan,
      });
      setV((old) => ({ ...old, plan: p, plan_id: p.id }));
      setPlan(p.notes);
      setPlanChanged(false);
      setStale(null);
      setMessage("План збережено");
    });
  }
  const formDownload = (form) =>
    act(async () => {
      const d = await care.document(v.event_id, form);
      downloadBase64(
        d.data,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        d.filename,
      );
    });
  return (
    <div className="page care-page care-stack">
      <UnsavedNavigationGuard when={dirty || planChanged || !!reason} />
      <button className="btn ghost small care-back" onClick={back}>
        {location.state?.fromEvent
          ? "До заходу"
          : location.state?.fromReport
            ? "До звіту"
            : "До супроводу"}
      </button>
      <header className="care-visit-header">
        <div className="care-heading">
          <h1>{v.person}</h1>
          <StatusBadge status={v.status} />
        </div>
        <p>
          {fmtDate(v.date)} {v.start_time?.slice(0, 5)} · {v.responsible}
        </p>
      </header>
      {v.previous_summary && (
        <div className="care-card">
          <h3>Попередній прийом · {fmtDate(v.previous_summary.date)}</h3>
          <div>{v.previous_summary.conclusion}</div>
          {v.previous_summary.homework && (
            <div>Домашнє завдання — {v.previous_summary.homework}</div>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {stale && (
        <details className="care-card">
          <summary>Збережена редакція</summary>
          <p>{stale.notes.conclusion || "Висновку поки немає"}</p>
          <button
            className="btn ghost"
            onClick={() => {
              setV(stale);
              setNotes(stale.notes);
              setPlan(stale.plan?.notes || emptyPlan());
              setPlanChanged(false);
              setStale(null);
              setReason("");
              setError("");
            }}
          >
            Відкрити збережену редакцію замість локальних змін
          </button>
        </details>
      )}
      <form className="care-card" onSubmit={submitVisit}>
        <div className="care-heading">
          <h2>Запис прийому</h2>
          {!closed && v.status === "completed" && !correct && (
            <button
              type="button"
              className="btn ghost small"
              onClick={() => setCorrect(true)}
            >
              Внести уточнення
            </button>
          )}
        </div>
        <fieldset disabled={busy || readOnly} className="care-stack">
          <div className="care-fields">
            <label>
              Вид послуги
              <select
                className="select"
                value={notes.service}
                onChange={(e) => set("service", e.target.value)}
              >
                <ListOptions items={services} />
              </select>
            </label>
            <label>
              Місце проведення
              <input
                className="input"
                maxLength={200}
                value={notes.place}
                onChange={(e) => set("place", e.target.value)}
              />
            </label>
          </div>
          <details>
            <summary>Підстава та заміна спеціаліста</summary>
            <div className="care-stack">
              <fieldset
                disabled={user.role !== "admin"}
                className="care-fields"
              >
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
                    <ListOptions items={bases} />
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
                      <input
                        className="input"
                        type="date"
                        required
                        value={notes.referral_date || ""}
                        onChange={(e) => set("referral_date", e.target.value)}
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
              <label>
                Хто проводив прийом у разі заміни
                <input
                  className="input"
                  maxLength={200}
                  value={notes.actual_specialist}
                  onChange={(e) => set("actual_specialist", e.target.value)}
                />
              </label>
            </div>
          </details>
          {Object.entries(fields).map(([key, label]) => (
            <Note
              key={key}
              label={label}
              value={notes[key]}
              onChange={(val) => set(key, val)}
            />
          ))}
          {correct && (
            <label>
              Причина уточнення
              <input
                className="input"
                required
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          )}
        </fieldset>
        {!readOnly && (
          <div className="care-actions">
            <button className="btn primary" disabled={busy}>
              Зберегти запис
            </button>
            {!v.occurred && (
              <button value="complete" className="btn ghost" disabled={busy}>
                Завершити прийом
              </button>
            )}
          </div>
        )}
      </form>
      <div className="care-actions">
        {!closed && !v.occurred && (
          <button
            className="btn ghost"
            disabled={dirty || planChanged}
            onClick={() =>
              navigate(
                `/questionnaires?event=${v.event_id}&respondent=${v.respondent_id}&new=1`,
              )
            }
          >
            Призначити тестування
          </button>
        )}
        {v.next_id ? (
          <button
            className="btn ghost"
            onClick={() => navigate(`/care/visits/${v.next_id}`)}
          >
            Відкрити наступний контакт
          </button>
        ) : (
          !closed &&
          v.revision > 0 &&
          !follow && (
            <button
              className="btn ghost"
              disabled={dirty || planChanged}
              onClick={() => setFollow(true)}
            >
              Запланувати наступний контакт
            </button>
          )
        )}
        {v.available_plan && !v.plan && !closed && (
          <button
            className="btn ghost"
            disabled={busy || dirty}
            onClick={() =>
              act(async () => {
                await care.attach(v.event_id, v.available_plan.id);
                const fresh = await care.visit(v.event_id);
                setV(fresh);
                setPlan(fresh.plan.notes);
                setPlanOpen(true);
              })
            }
          >
            Продовжити чинний план
          </button>
        )}
        {v.revision > 0 && !v.available_plan && !planOpen && !closed && (
          <button
            className="btn ghost"
            disabled={dirty}
            onClick={() => setPlanOpen(true)}
          >
            Створити план допомоги
          </button>
        )}
      </div>
      {follow && (
        <AppointmentForm
          respondentId={v.respondent_id}
          previous={v.event_id}
          onCancel={() => setFollow(false)}
          onOpen={(id) => navigate(`/care/visits/${id}`)}
        />
      )}
      {planOpen && (
        <form className="care-card" onSubmit={submitPlan}>
          <h2>План допомоги</h2>
          {v.plan && user.role === "admin" && !planLocked && (
            <button
              type="button"
              className="btn ghost small"
              disabled={busy || planChanged || dirty}
              onClick={() =>
                act(async () => {
                  const p = await care.transfer(v.event_id, v.plan.revision);
                  setV((old) => ({ ...old, plan: p }));
                  setMessage(
                    "Відповідальний відповідає чинному закріпленню ПсС",
                  );
                })
              }
            >
              Передати чинному закріпленому психологу
            </button>
          )}
          <fieldset disabled={busy || planLocked} className="care-stack">
            <Note
              label="Запит"
              required
              value={plan.request}
              onChange={(x) => setP("request", x)}
            />
            <div className="care-fields care-decision-fields">
              <label>
                Рішення щодо участі
                <select
                  className="select"
                  value={plan.consent}
                  onChange={(e) => {
                    const consent = e.target.value;
                    setPlan((p) => ({
                      ...p,
                      consent,
                      state: consent === "given" ? "active" : "declined",
                      coordination: "",
                      video_consent: false,
                    }));
                    setPlanChanged(true);
                  }}
                >
                  <ListOptions
                    items={{
                      given: "Надано згоду",
                      declined: "Відмова",
                      withdrawn: "Згоду відкликано",
                    }}
                  />
                </select>
              </label>
              <label>
                Дата рішення
                <input
                  className="input"
                  type="date"
                  required
                  value={plan.consent_date}
                  onChange={(e) => setP("consent_date", e.target.value)}
                />
              </label>
            </div>
            {plan.consent === "given" && (
              <>
                <Note
                  label="Цілі"
                  required
                  value={plan.goals}
                  onChange={(x) => setP("goals", x)}
                />
                <Note
                  label="Ознаки змін"
                  required
                  value={plan.indicators}
                  onChange={(x) => setP("indicators", x)}
                />
                <details>
                  <summary>Координація та додатковий спеціаліст</summary>
                  <div className="care-stack">
                    <label>
                      Погоджений обсяг координації
                      <input
                        className="input"
                        value={plan.coordination}
                        onChange={(e) => setP("coordination", e.target.value)}
                      />
                    </label>
                    <label>
                      Додатковий спеціаліст
                      <input
                        className="input"
                        value={plan.additional_specialist}
                        onChange={(e) =>
                          setP("additional_specialist", e.target.value)
                        }
                      />
                    </label>
                    <label className="care-check">
                      <input
                        type="checkbox"
                        checked={plan.video_consent}
                        onChange={(e) =>
                          setP("video_consent", e.target.checked)
                        }
                      />{" "}
                      Є окремий письмовий дозвіл на відеозапис для супервізії
                    </label>
                  </div>
                </details>
                <label className="care-plan-status">
                  Стан плану
                  <select
                    className="select"
                    value={plan.state}
                    onChange={(e) => setP("state", e.target.value)}
                  >
                    <ListOptions
                      items={{ active: "Триває", completed: "Завершено" }}
                    />
                  </select>
                </label>
              </>
            )}
            {plan.state !== "active" && (
              <Note
                label="Підсумок роботи"
                required={plan.state === "completed"}
                value={plan.outcome}
                onChange={(x) => setP("outcome", x)}
              />
            )}
          </fieldset>
          {!planLocked && (
            <button className="btn primary care-inline-action" disabled={busy}>
              Зберегти план
            </button>
          )}
        </form>
      )}
      {v.revision > 0 && (
        <section className="care-card">
          <h2>Документи прийому</h2>
          <div className="care-actions">
            {Object.entries({
              ...(v.plan ? { VIII: "План допомоги", XI: "Згода" } : {}),
              X: "Щоденник спостережень",
              ...(v.occurred ? { IX: "Проєкт довідки" } : {}),
            }).map(([key, label]) => (
              <button
                key={key}
                disabled={busy || dirty || planChanged}
                className="btn ghost"
                onClick={() => formDownload(key)}
              >
                {label}
              </button>
            ))}
          </div>
        </section>
      )}
      {v.revision > 0 && (
        <details
          className="care-card"
          onToggle={(e) => setShowHistory(e.currentTarget.open)}
        >
          <summary>Історія змін</summary>
          {showHistory && (
            <CareChangeLog
              key={v.revision + "-" + v.plan?.revision}
              id={v.event_id}
            />
          )}
        </details>
      )}
      <CareCertificates
        visit={v}
        disabled={dirty || planChanged || busy}
        onIssued={(r) =>
          setV((old) => ({
            ...old,
            certificates: [r, ...old.certificates.filter((x) => x.id !== r.id)],
          }))
        }
      />
    </div>
  );
}
export default function CareVisitPage({ currentUser, onOpenEvent }) {
  const { id } = useParams(),
    [record, setRecord] = useState(null),
    [registry, setRegistry] = useState(null),
    [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    async function load() {
      try {
        const v = await care.visit(id);
        if (alive) setRecord(v);
      } catch (e) {
        if (e.status === 403)
          try {
            const packet = await careCertificates.context(id);
            if (alive) setRegistry(packet);
            return;
          } catch {
            /* No registration assignment either. */
          }
        if (alive) setError(e.message);
      }
    }
    load();
    return () => {
      alive = false;
    };
  }, [id]);
  if (error)
    return (
      <div role="alert" className="page">
        {error}
      </div>
    );
  if (registry)
    return (
      <div className="page care-page care-stack">
        <h1>{registry.person}</h1>
        <p>Прийом · {fmtDate(registry.occurred)}</p>
        <CareCertificates
          visit={registry}
          onIssued={(r) =>
            setRegistry((old) => ({
              ...old,
              certificates: [
                r,
                ...old.certificates.filter((c) => c.id !== r.id),
              ],
            }))
          }
        />
      </div>
    );
  return record ? (
    <CareEditor initial={record} user={currentUser} onOpenEvent={onOpenEvent} />
  ) : (
    <p role="status">Відкриваємо прийом…</p>
  );
}
