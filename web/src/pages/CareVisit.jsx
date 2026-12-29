import { specialistStatus } from "../lib/test-labels.js";
import { useGuidance } from "../help/guidance-context.js";
import { useGuidanceAction } from "../help/guidance-context.js";
import { GuideSlot } from "../help/Guidance.jsx";
import { GuideTrigger } from "../help/Guide.jsx";
import { DraftStatus } from "../components/ProfessionalDraft.jsx";
import { useProfessionalDraft } from "../lib/use-professional-draft.js";
import BasisFields from "../components/BasisFields.jsx";
import Icon from "../components/Icon.jsx";
import StableResults from "../components/StableResults.jsx";
import LoadError from "../components/LoadError.jsx";
import DateField from "../components/DateField.jsx";
import { useCallback, useEffect, useId, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { care, careCertificates, questionnaires, workflow } from "../api/index.js";
import CareCertificates from "../components/CareCertificates.jsx";
import { AppointmentForm } from "../components/CareHistory.jsx";
import UnsavedNavigationGuard from "../components/UnsavedNavigationGuard.jsx";
import { StatusBadge } from "../components/StatusBadge.jsx";
import { certificateTime, fmtDate, todayLocal, visitBasisLabels } from "../lib/people.js";
import { downloadBase64 } from "../lib/downloads.js";
import { useRetryFocus } from "../lib/focus.js";
import useRetryLoad from "../lib/use-retry-load.js";
import { safeReturn } from "../lib/clinical-workflow.jsx";
import { useProcessWorkspace } from "../lib/use-process-workspace.js";

const services = {
  consultation: "Консультаційна бесіда",
  express: "Експрес-діагностика",
  assessment: "Поглиблене психологічне обстеження",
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
  consent: "",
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
function Note({
  label,
  value,
  onChange,
  disabled,
  required,
  guideTarget,
  maxLength = 5000,
}) {
  const labelId = useId();
  return (
    <label>
      <span id={labelId}>{label}</span>
      <textarea
        data-guide={guideTarget}
        aria-labelledby={labelId}
        className="input"
        rows="2"
        maxLength={maxLength}
        value={value || ""}
        disabled={disabled}
        required={required}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

function CareChangeLog({ id }) {
  const [offset, setOffset] = useState(0);
  const load = useCallback(() => care.changes(id, offset), [id, offset]);
  const { data: page, error, loading, retry } = useRetryLoad(load);
  return (
    <StableResults label="Історія змін" className="care-stack" scope={id} keepRows={loading || page?.items.length} pending={loading}>
      {error && <LoadError message={error} onRetry={retry} />}
      {loading && <p role="status">Завантаження змін…</p>}
      {page?.items.map((r) => (
        <p key={r.kind + r.revision}>
          {fmtDate(r.at)} · {r.author} · {r.reason} (ред. {r.revision})
        </p>
      ))}
      {page?.items.length === 0 && <p>Змін поки немає.</p>}
      {(offset > 0 || page?.more) && (
        <div className="care-actions">
          <button data-results-nav type="button" className="btn ghost small" disabled={!offset} onClick={() => setOffset(offset - 20)}>
            Назад
          </button>
          <button data-results-nav type="button" className="btn ghost small" disabled={!page?.more} onClick={() => setOffset(offset + 20)}>
            Далі
          </button>
        </div>
      )}
    </StableResults>
  );
}
export function PlanFields({ plan, disabled, change, results }) {
  const setP = (key, value) => change({ [key]: value });
  return (
    <fieldset disabled={disabled} className="care-stack">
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
            aria-label="Рішення щодо участі"
            required
            value={plan.consent}
            onChange={(e) => {
              const consent = e.target.value;
              change({
                consent,
                state: consent === "given" ? "active" : "declined",
                coordination: "",
                video_consent: false,
              });
            }}
          >
            <option value="" disabled>
              Оберіть рішення
            </option>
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
          <DateField aria-label="Дата рішення"
            required
            value={plan.consent_date}
            onChange={(iso) => setP("consent_date", iso)}
          />
        </label>
      </div>
      {plan.consent === "given" && (
        <>
          <Note
            label="Цілі" guideTarget="plan.goals"
            required
            value={plan.goals}
            onChange={(x) => setP("goals", x)}
          />
          <Note
            label="Ознаки змін" guideTarget="plan.indicators"
            required
            value={plan.indicators}
            onChange={(x) => setP("indicators", x)}
          />
          <details>
            <summary>Відомості для плану Г.VIII</summary>
            <div className="care-stack">
              <Note
                label="Формулювання індивідуального випадку"
                value={plan.formulation}
                onChange={(v) => setP("formulation", v)}
              />
              <Note
                label="Попередження повторних епізодів"
                value={plan.prevention}
                onChange={(v) => setP("prevention", v)}
              />
              <Note
                label="Супервізія та її підстава"
                value={plan.supervision}
                onChange={(v) =>
                  change({
                    supervision: v,
                    ...(!v ? { supervision_on: null } : {}),
                  })
                }
              />
              {plan.supervision && (
                <label>
                  Дата супервізії
                  <DateField aria-label="Дата супервізії"
                    required
                    value={plan.supervision_on || ""}
                    max={todayLocal()}
                    onChange={(iso) => setP("supervision_on", iso)}
                  />
                </label>
              )}
              {results && (
                <>
                  <label>
                    Психодіагностика
                    <select
                      className="select"
                      value={plan.diagnostics_status || "unspecified"}
                      onChange={(e) =>
                        change({
                          diagnostics_status: e.target.value,
                          result_ids: [],
                        })
                      }
                    >
                      <option value="unspecified">
                        Відомості ще не внесено
                      </option>
                      <option value="not_performed">Не проводилась</option>
                      {results.length > 0 && (
                        <option value="selected">
                          Долучити результати прийомів
                        </option>
                      )}
                    </select>
                  </label>
                  {plan.diagnostics_status === "selected" &&
                    results.map((r) => (
                      <label key={r.id} className="care-check">
                        <input
                          type="checkbox"
                          checked={(plan.result_ids || []).includes(r.id)}
                          onChange={(e) =>
                            setP(
                              "result_ids",
                              e.target.checked
                                ? [...(plan.result_ids || []), r.id]
                                : (plan.result_ids || []).filter(
                                    (v) => v !== r.id,
                                  ),
                            )
                          }
                        />
                        {r.title} · {fmtDate(r.date)}
                      </label>
                    ))}
                </>
              )}
            </div>
          </details>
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
                  onChange={(e) => setP("video_consent", e.target.checked)}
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
  );
}

const hasSavedResults = (item) => item.status === "scored" || item.completed > 0;

function CareEditor({ initial, user, onOpenEvent }) {
  const guidanceAction = useGuidanceAction();
  const guidance = useGuidance();
  const processWorkspace = useProcessWorkspace(user, { retainNavigation: true });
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
  const [visitFeedback, setVisitFeedback] = useState(false);
  const repair = v.status === "completed" && !v.occurred;
  const [planChanged, setPlanChanged] = useState(false);
  const dirty = JSON.stringify(notes) !== JSON.stringify(v.notes);
  const visitScope = useId();
  const closed = !v.can_write || v.archived || v.status === "cancelled";
  const canAssign = v.can_assign_tests && !closed && !v.occurred && v.status !== "completed";
  const readOnly = closed || (v.status === "completed" && !correct);
  const visitGuidance = guidance?.run?.goal.id === "visit";
  const ambientVisit = guidance?.automatic;
  const testOnly = guidance?.run?.goal.testOnly;
  const visitTests = v.testing;
  const [testReview, setTestReview] = useState(null);
  // The visit summary reports scoring. Review is stored in the attempt or assessment.
  useEffect(() => {
    if (!visitGuidance || testOnly || !visitTests?.length) return;
    const scored = visitTests.filter(hasSavedResults);
    if (!scored.length) return;
    let active = true;
    Promise.allSettled(scored.map(async (item) => {
      if (item.kind === "assessment") return !!(await workflow.assessment(item.id)).conclusion;
      return specialistStatus(await questionnaires.detail(item.id)) === "conclusion_recorded";
    })).then((reviews) => {
      if (active) setTestReview({
        tests: visitTests,
        complete: reviews.every((review) => review.status === "fulfilled" && review.value),
      });
    });
    return () => { active = false; };
  }, [visitGuidance, testOnly, visitTests]);
  const hasScoredTest = visitTests?.some(hasSavedResults);
  const activeTests = visitTests?.some((item) => item.can_continue || item.status === "assigned" || item.status === "in_progress");
  const needsTesting = activeTests ||
    (hasScoredTest && (testReview?.tests !== visitTests || !testReview.complete));
  const hasConclusion = !!notes.conclusion?.trim();
  const closeVisitHint = hasConclusion
    ? "Якщо зустріч відбулася, звірте запис і натисніть «Завершити прийом»."
    : "Після зустрічі заповніть «Висновок» і натисніть «Завершити прийом».";
  let visitGuideTarget;
  let visitGuideAction = "Перевірте доступний запис прийому.";
  let visitGuideExpected;
  if (ambientVisit && (v.occurred || readOnly)) {
    visitGuideAction = v.occurred ? "Прийом завершено. Перевірте збережений запис." : "Перегляньте доступні дані прийому.";
  } else if (ambientVisit && hasScoredTest && !activeTests) {
    visitGuideTarget = "visit.tests";
    visitGuideAction = "Результати доступні в розділі «Тестування цього прийому».";
    visitGuideExpected = closeVisitHint;
  } else if (testOnly && visitTests?.length) {
    visitGuideTarget = "visit.tests";
    const reviewedAttempt = guidance.run.confirmed["attempt.review"] &&
      visitTests.some((item) => item.id === guidance.run.records.attempt && item.status === "scored");
    visitGuideAction = reviewedAttempt ? "Оцінений тест є в цьому прийомі."
      : "У «Тестування цього прийому» відкрийте потрібну спробу.";
    visitGuideExpected = "Статус прийому перевіряйте окремо.";
  } else if (needsTesting && !testOnly) {
    visitGuideTarget = "visit.tests";
    visitGuideAction = "У «Тестування цього прийому» відкрийте потрібну спробу, щоб продовжити тестування або перевірити оцінку.";
  } else if (canAssign && !hasScoredTest) {
    visitGuideTarget = dirty ? "visit.save" : "visit.assign";
    const assignHint = dirty ? "збережіть запис і натисніть «Призначити тестування»" : "натисніть «Призначити тестування»";
    visitGuideAction = testOnly
      ? (dirty ? "Збережіть запис, щоб призначити тестування." : "Натисніть «Призначити тестування» у цьому прийомі.")
      : `Якщо потрібен тест, ${assignHint} до завершення прийому.`;
    if (!testOnly) visitGuideExpected = hasConclusion
      ? "Якщо тест не потрібен і зустріч відбулася, натисніть «Завершити прийом»."
      : "Якщо тест не потрібен, після зустрічі внесіть висновок і натисніть «Завершити прийом».";
  } else if (v.occurred) {
    visitGuideAction = "Прийом завершено. Перевірте збережений запис.";
  } else if (!testOnly && !readOnly) {
    visitGuideTarget = hasConclusion ? "visit.complete" : "visit.conclusion";
    visitGuideAction = hasScoredTest ? "Оцінений тест є в цьому прийомі." : closeVisitHint;
    if (hasScoredTest) visitGuideExpected = closeVisitHint;
  }
  const guideCanComplete = visitGuideTarget === "visit.complete" || visitGuideTarget === "visit.conclusion";
  const guideNeedsSave = !v.revision || (dirty && !guideCanComplete && visitGuideTarget !== "visit.save");
  const canScheduleContact = !closed && v.revision > 0 && !follow && !v.next_id;
  const blockedActions = [canScheduleContact && "запланувати наступний контакт", canAssign && "призначити тестування"]
    .filter(Boolean).join(" або ");
  const pendingSave = dirty && planChanged ? "Збережіть запис прийому та план допомоги"
    : dirty ? "Спочатку збережіть запис прийому" : "Збережіть план допомоги";
  const planEnded = v.plan && v.plan.notes.state !== "active";
  const planLocked = closed || (!!v.plan && v.plan.notes.state !== "active");
  const visitDraft = useProfessionalDraft(
    "visit",
    v.event_id,
    v.revision,
    notes,
    dirty,
    !readOnly && v.status !== "completed",
  );
  const planDraft = useProfessionalDraft(
    v.plan ? "plan" : "new-plan",
    v.plan?.id || v.event_id,
    v.plan?.revision ?? v.revision,
    plan,
    planChanged,
    planOpen && !planLocked,
  );
  function set(k, val) {
    setNotes((n) => ({ ...n, [k]: val }));
    setMessage("");
  }
  function back() {
    if (location.state?.fromEvent) {
      const origin = safeReturn(location.state.returnTo, null);
      if (origin) navigate(origin, { state: location.state.returnState });
      else navigate(-1);
      onOpenEvent(v.event_id);
    } else {
      navigate(
        safeReturn(
          location.state?.returnTo,
          `/respondents/${v.respondent_id}?section=${processWorkspace ? "work" : "care"}`,
        ),
        { state: location.state?.returnState },
      );
    }
  }
  function openCareSubject(id, subject = "visits") {
    navigate(`/care/${subject}/${id}`, {
      state: {
        returnTo: location.pathname + location.search,
        returnState: location.state,
      },
    });
  }
  function backLabel() {
    const originPath = safeReturn(location.state?.returnTo, "").split("?")[0];
    if (location.state?.fromEvent) return "До заходу";
    if (location.state?.fromReport) return "До звіту";
    if (originPath === "/") return "До робочого столу";
    if (originPath.startsWith("/care/visits/")) return "До попереднього прийому";
    if (originPath.startsWith("/care/plans/")) return "До плану допомоги";
    if (originPath.startsWith("/respondents/")) return "До картки респондента";
    return processWorkspace ? "До картки респондента" : "До супроводу";
  }
  async function act(fn, atVisit = false) {
    setVisitFeedback(atVisit);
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
    const confirm = guidanceAction(complete ? "visit.complete" : "visit.save");
    act(async () => {
      const r = await care.save(v.event_id, {
        revision: v.revision,
        notes,
        complete,
        correction: reason,
      });
      if (!complete || r.occurred) confirm({ visit: v.event_id, person: v.respondent_id });
      setNotes(r.notes);
      setV((old) => r.revision === old.revision ? { ...old, ...r } : {
        ...old, ...r, registration_sent: null, can_register: false, registrars: [],
        registration_unavailable: !!r.occurred,
      });
      setReason("");
      setCorrect(false);
      setStale(null);
      setMessage(complete ? "Прийом завершено" : "Запис збережено");
      try {
        const fresh = await care.visit(v.event_id);
        setV(fresh);
        setNotes(fresh.notes);
      } catch {
        // The write succeeded. Leave registration disabled until it can be refreshed.
      }
    }, true);
  }
  function submitPlan(e) {
    e.preventDefault();
    const confirm = guidanceAction("plan.save");
    act(async () => {
      const p = await care.plan(v.event_id, {
        revision: v.plan?.revision || 0,
        notes: plan,
      });
      confirm({ visit: v.event_id, person: v.respondent_id, plan: p.id });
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
    <div id={visitScope + "-body"} className="page care-page care-stack">
      <UnsavedNavigationGuard
        when={
          (dirty && !visitDraft.saved) ||
          (planChanged && !planDraft.saved) ||
          !!reason
        }
      />
      <button className="btn ghost small care-back" onClick={back}>
        {backLabel()}
      </button>
      <GuideSlot goals="work" number={3} action="Ви відкрили прийом. Звірте дату, час і людину." />
      <header className="care-visit-header">
        <div className="care-heading">
          <h1>{v.person}</h1>
          <StatusBadge status={v.status} />
        </div>
        <p>
          {v.control_reason ? "Контрольний прийом" : "Індивідуальний прийом"} ·{" "}
          {fmtDate(v.date)} {v.start_time?.slice(0, 5)} · {v.responsible}
        </p>
        {v.control_reason && <p>Підстава контрольного прийому · {v.control_reason}</p>}
        <div className="care-card care-stack">
          <p>{v.plan
            ? (planEnded ? (v.plan.notes.state === "declined" ? "Відмова від плану" : "План завершено") : "Прийом за чинним планом")
            : v.plan_id ? "Прийом пов’язано з планом допомоги" : "Самостійний прийом"}</p>
          {(v.plan || v.available_plan)?.notes.goals && (
            <p>Ціль плану · {(v.plan || v.available_plan).notes.goals}</p>
          )}
          {(v.plan || v.available_plan) && (
            <div className="care-actions">
              <button
                data-guide="plan.existing"
                className={planEnded && !closed ? "btn primary" : "btn ghost"}
                onClick={() => openCareSubject((v.plan || v.available_plan).id, "plans")}
              >
                {planEnded && !closed
                  ? "До контрольного прийому в плані"
                  : "Відкрити план допомоги"}
              </button>
              {v.available_plan && !v.plan && !closed && (
                <button
                  className="btn secondary"
                  disabled={busy || dirty || planChanged}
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
                  Приєднати прийом до плану
                </button>
              )}
            </div>
          )}
        </div>
      </header>
      {v.previous_summary && (
        <div className="care-card">
          <h3>Попередній прийом · {fmtDate(v.previous_summary.date)} {v.previous_summary.start_time?.slice(0, 5)}</h3>
          <div>{v.previous_summary.conclusion}</div>
          {v.previous_summary.homework && (
            <div>Домашнє завдання — {v.previous_summary.homework}</div>
          )}
        </div>
      )}
      {!visitFeedback && error && <p role="alert">{error}</p>}
      {!visitFeedback && message && <p role="status">{message}</p>}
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
        <GuideSlot goals="plan" number={null} person={v.respondent_id} record="visit" recordId={v.event_id} bindRecord
          enabled={!v.revision && !readOnly && !repair} target="visit.save" step="plan.first-visit" />
        <GuideSlot ambient goals="visit" number={null} visit={v.event_id} record="visit" recordId={v.event_id} bindRecord
          person={v.respondent_id} enabled={!readOnly && guideNeedsSave && !repair}
          target={busy ? undefined : notes.place || notes.conclusion ? "visit.save" : "visit.service"}
          action={notes.place || notes.conclusion ? "Звірте висновок і натисніть «Зберегти запис»."
            : "Почніть із полів «Вид послуги» та «Місце проведення»."}
          expected={notes.place || notes.conclusion ? "«Запис збережено» підтвердить запис. Прийом залишиться відкритим." : "Нижче внесіть дані прийому."} />
        <DraftStatus
          draft={visitDraft}
          restore={(fields) => setNotes({ ...v.notes, ...fields })}
        />
        <div className="care-heading">
          <h2>Запис прийому</h2>
          <GuideTrigger topic="visit" capabilities={{
            visitWrite: !readOnly && !repair, visitComplete: !readOnly && !v.occurred,
            visitCorrect: !closed && v.status === "completed", visitAssign: canAssign,
            visitPlan: !closed && v.revision > 0, nextVisit: !closed && v.revision > 0,
            registerBasis: !closed && v.can_set_basis,
          }} />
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
        {repair && correct && (
          <p className="hint">Підтвердьте, що прийом відбувся у вказану дату, і внесіть висновок.</p>
        )}
        <fieldset disabled={busy || readOnly} className="care-stack">
          <div className="care-fields">
            <label>
              Вид послуги
              <select data-guide="visit.service"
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
              <BasisFields
                notes={notes}
                setNotes={setNotes}
                disabled={!initial.can_set_basis}
              />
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
              guideTarget={key === "conclusion" ? "visit.conclusion" : undefined}
              onChange={(val) => set(key, val)}
            />
          ))}
          <div className="care-stack">
            <label className="care-referral-toggle">
              <input
                type="checkbox"
                checked={!!notes.outgoing_referral}
                onChange={(e) =>
                  set(
                    "outgoing_referral",
                    e.target.checked
                      ? {
                          issued_on: v.occurred || v.date,
                          kind: "",
                          recipient: "",
                          reason: "",
                        }
                      : null,
                  )
                }
              />
              Оформлено перенаправлення
            </label>
            {notes.outgoing_referral && (
              <div className="care-fields">
                <label className="field">
                  <span>Дата направлення</span>
                  <DateField aria-label="Дата направлення"
                    value={notes.outgoing_referral.issued_on}
                    onChange={(value) =>
                      set("outgoing_referral", {
                        ...notes.outgoing_referral,
                        issued_on: value,
                      })
                    }
                  />
                </label>
                <label className="field">
                  <span>Вид направлення</span>
                  <select
                    className="select"
                    required
                    value={notes.outgoing_referral.kind}
                    onChange={(e) =>
                      set("outgoing_referral", {
                        ...notes.outgoing_referral,
                        kind: e.target.value,
                      })
                    }
                  >
                    <option value="">Оберіть вид</option>
                    <option value="psychologist">До психолога</option>
                    <option value="psychiatrist">До психіатра</option>
                    <option value="examination">На позачерговий огляд</option>
                    <option value="other">Інше направлення</option>
                  </select>
                </label>
                <label className="field">
                  <span>Куди або до кого</span>
                  <input
                    className="input"
                    required
                    maxLength={200}
                    value={notes.outgoing_referral.recipient}
                    onChange={(e) =>
                      set("outgoing_referral", {
                        ...notes.outgoing_referral,
                        recipient: e.target.value,
                      })
                    }
                  />
                </label>
                <Note
                  required
                  maxLength={1000}
                  label="Причина направлення"
                  value={notes.outgoing_referral.reason}
                  onChange={(value) =>
                    set("outgoing_referral", {
                      ...notes.outgoing_referral,
                      reason: value,
                    })
                  }
                />
              </div>
            )}
          </div>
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
            {!repair && (
              <button data-guide="visit.save" className={v.occurred ? "btn primary" : "btn secondary"} disabled={busy}>
                Зберегти запис
              </button>
            )}
            {!v.occurred && (
              <button data-guide="visit.complete" value="complete" className="btn primary" disabled={busy}>
                Завершити прийом
              </button>
            )}
          </div>
        )}
        {visitFeedback && error && <p role="alert">{error}</p>}
        {visitFeedback && message && <p role="status">{message}</p>}
        {visitFeedback && message && v.occurred && (
          <button type="button" className="btn ghost small" onClick={back}>{backLabel()}</button>
        )}
      </form>
      {v.testing?.length > 0 && (
        <section data-guide="visit.tests" tabIndex={-1} className="care-card care-stack">
          <h2>Тестування цього прийому</h2>
          <ul className="person-records">
            {v.testing.map((item) => (
              <li key={item.kind + item.id}>
                <button
                  type="button"
                  className="person-record"
                  disabled={dirty || planChanged}
                  onClick={() =>
                    navigate(
                      (item.kind === "assessment"
                        ? "/assessments/"
                        : "/questionnaires/") + item.id,
                      {
                        state: {
                          returnTo: location.pathname,
                          returnState: location.state,
                        },
                      },
                    )
                  }
                >
                  <span>
                    <strong>{item.title}</strong>
                    <small>
                      {item.kind === "assessment"
                        ? item.total
                          ? `Набір методик · Завершено ${item.completed} із ${item.total}`
                          : "Набір методик"
                        : "Окрема методика"}
                    </small>
                  </span>
                  <span className="person-record-state">
                    {
                      {
                        scored: "Результат",
                        completed: "Результати",
                        assigned: "Призначено",
                        cancelled: "Скасовано",
                        in_progress: "Триває",
                        interrupted: "Є скасована методика",
                      }[item.status]
                    }
                  </span>
                  <Icon name="chevron" size={16} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {blockedActions && (dirty || planChanged) && (
        <p className="hint">{pendingSave}, щоб {blockedActions}.</p>
      )}
      <div className="care-actions">
        <GuideSlot ambient goals="visit" number={null} targetScope={visitScope + "-body"} visit={v.event_id} record="visit" recordId={v.event_id} bindRecord
          person={v.respondent_id} enabled={v.revision > 0 && !planChanged && (!guideNeedsSave || readOnly)}
          target={visitGuideTarget} action={visitGuideAction} expected={visitGuideExpected} />
        {canAssign && (
          <button
            className="btn ghost"
            data-guide="visit.assign"
            disabled={dirty || planChanged}
            onClick={() =>
              navigate(
                `/questionnaires?event=${v.event_id}&respondent=${v.respondent_id}&new=1`,
                { state: { returnTo: location.pathname + location.search, returnState: location.state } },
              )
            }
          >
            Призначити тестування
          </button>
        )}
        <GuideSlot goals="plan" number={5} record="nextVisit" recordId={v.event_id}
          enabled={!!guidance?.run?.confirmed["plan.contact"] && guidance.run.records.nextVisit === v.event_id}
          action="Наступний контакт заплановано. Звірте дату й час у заголовку прийому." />
        <GuideSlot goals="plan" number={null} visit={v.event_id} person={v.respondent_id} record="visit" recordId={v.event_id} bindRecord
          enabled={!follow && (!planOpen || !!v.plan) && (v.revision > 0 || readOnly || repair)}
          targetScope={visitScope + "-body"}
          target={guidance?.run?.confirmed["plan.save"] ? "visit.next"
            : v.available_plan || v.plan ? "plan.existing"
            : !closed && dirty ? "visit.save" : !closed && v.revision > 0 ? "plan.open" : undefined}
          action={guidance?.run?.confirmed["plan.save"] ? "План збережено. За потреби відкрийте або заплануйте наступний контакт."
            : v.available_plan || v.plan ? "Скористайтеся посиланням на план допомоги в цьому прийомі."
            : !closed && dirty ? "Збережіть зміни цього прийому, щоб відкрити план."
            : !closed && v.revision > 0 ? "Натисніть «Створити план допомоги» у цьому прийомі."
            : "Перевірте стан прийому. Створення плану в цьому записі зараз недоступне."} />
        {v.next_id ? (
          <button
            className="btn ghost"
            data-guide="visit.next" onClick={() => openCareSubject(v.next_id)}
          >
            Відкрити наступний контакт
          </button>
        ) : (
          canScheduleContact && (
            <button
              className="btn ghost"
              disabled={dirty || planChanged}
              data-guide="visit.next" onClick={() => setFollow(true)}
            >
              {planEnded ? "Новий прийом поза планом" : "Запланувати наступний контакт"}
            </button>
          )
        )}
         {v.revision > 0 && !v.available_plan && !planOpen && !closed && (
          <button
            className="btn ghost"
            disabled={dirty}
            data-guide="plan.open" onClick={() => setPlanOpen(true)}
          >
            Створити план допомоги
          </button>
        )}
      </div>
      {follow && (
        <AppointmentForm
          respondentId={v.respondent_id}
          previous={v.event_id}
          planId={v.plan && !planEnded ? v.plan.id : undefined}
          onCancel={() => setFollow(false)}
          title={planEnded ? "Новий прийом поза планом" : undefined}
          onOpen={openCareSubject}
        />
      )}
      {planOpen && (
        <form className="care-card" onSubmit={submitPlan}>
          <GuideSlot ambient goals="plan" number={null} priority={25} visit={v.event_id} enabled={!planLocked && (!v.plan || planChanged)}
            target={plan.consent === "given" && !plan.goals.trim() ? "plan.goals"
              : plan.consent === "given" && !plan.indicators.trim() ? "plan.indicators" : "plan.save"}
            action={plan.consent === "given" ? "За наявності згоди заповніть «Цілі» й «Ознаки змін». Натисніть «Зберегти план»."
              : "Внесіть запит, дату й зафіксоване рішення людини. Натисніть «Зберегти план»."} />
          <h2>План допомоги</h2>
          <DraftStatus
            draft={planDraft}
            restore={(fields) => {
              setPlan({ ...(v.plan?.notes || emptyPlan()), ...fields });
              setPlanChanged(true);
            }}
          />
          {v.can_transfer_by_assignment && !planLocked && (
            <button
              type="button"
              className="btn ghost small"
              disabled={busy || planChanged || dirty}
              onClick={() =>
                act(async () => {
                  await care.transfer(v.event_id, v.plan.revision);
                  const updated = await care.visit(v.event_id);
                  setV(updated);
                  setPlan(updated.plan?.notes || emptyPlan());
                  setMessage(
                    "Відповідальний відповідає чинному закріпленню ПсС",
                  );
                })
              }
            >
              Змінити за чинним закріпленням ПсС
            </button>
          )}
          <PlanFields
            plan={plan}
            disabled={busy || planLocked}
            change={(changes) => {
              setPlan((p) => ({ ...p, ...changes }));
              setPlanChanged(true);
            }}
          />
          {!planLocked && (
            <button data-guide="plan.save" className="btn primary care-inline-action" disabled={busy}>
              Зберегти план
            </button>
          )}
        </form>
      )}
      {v.revision > 0 && (
        <section className="care-card">
          <h2>Документи прийому</h2>
          {v.occurred && (
            <>
              <p>{visitBasisLabels[v.notes.basis] && v.notes.basis
                ? [visitBasisLabels[v.notes.basis], v.notes.basis_detail, v.notes.referral_number].filter(Boolean).join(" · ")
                : "Підставу не внесено"}</p>
              {!v.notes.basis && (v.can_set_basis && !closed ? (
                <Link
                  className="btn ghost small"
                  to={`/care/visits/${v.event_id}/basis`}
                  state={{ returnTo: location.pathname + location.search, returnState: location.state }}
                >
                  Зареєструвати підставу
                </Link>
              ) : (
                <p className="hint">Підставу можна звірити з уповноваженим психологом рівня 1.</p>
              ))}
              {v.certificate_excluded && (
                <div className="care-actions">
                  <p>Особисте звернення. Матеріали зберігаються в КПС без довідки Г.IX.</p>
                  {backLabel() === "До картки респондента" ? (
                    <button type="button" className="btn ghost small" onClick={back}>
                      До картки респондента
                    </button>
                  ) : (
                    <Link
                      className="btn ghost small"
                      to={`/respondents/${v.respondent_id}?section=${processWorkspace ? "work" : "care"}`}
                    >
                      До картки респондента
                    </Link>
                  )}
                </div>
              )}
            </>
          )}
          <div className="care-actions">
            {Object.entries({
              ...(v.plan ? { VIII: "Завантажити Г.VIII", XI: "Згода" } : {}),
              X: "Щоденник спостережень",
              ...(v.occurred && !v.certificate_excluded && !v.registration_unavailable
                ? { IX: "Проєкт довідки" } : {}),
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
        key={v.revision}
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
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0);
  const focusAfterRetry = useRetryFocus(!!(record || registry || error), () => document.getElementById("main-content"));
  const location = useLocation();
  const navigate = useNavigate();
  const registryRevision = new URLSearchParams(location.search).get("registration");
  const registryReturn = safeReturn(location.state?.returnTo, "/#care-registration");
  const fromPlanSchedule = location.state?.fromPlanSchedule;
  useEffect(() => {
    let alive = true;
    async function load() {
      try {
        if (registryRevision !== null) {
          const packet = await careCertificates.context(id, registryRevision);
          if (alive) setRegistry(packet);
          return;
        }
        const v = await care.visit(id);
        if (alive) setRecord(v);
      } catch (e) {
        if (!fromPlanSchedule && registryRevision === null && e.status === 403)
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
  }, [id, registryRevision, fromPlanSchedule, attempt]);
  if (error)
    return (
      <div className="page care-page care-stack">
        <LoadError message={error} onRetry={() => { focusAfterRetry(); setError(""); setAttempt(attempt + 1); }} />
        {registryRevision !== null && (
          <Link className="btn ghost small care-back" to={registryReturn}>До робочого столу</Link>
        )}
        {fromPlanSchedule && (
          <Link className="btn ghost small care-back"
            to={safeReturn(location.state.returnTo, "/respondents")}
            state={location.state.returnState}>
            До плану допомоги
          </Link>
        )}
        {location.state?.fromEvent && (
          <button className="btn ghost small care-back" onClick={() => {
            const origin = safeReturn(location.state.returnTo, null);
            if (origin) navigate(origin, { state: location.state.returnState });
            else navigate(-1);
            onOpenEvent(id);
          }}>До заходу</button>
        )}
      </div>
    );
  if (registry)
    return (
      <div className="page care-page care-stack">
        <Link className="btn ghost small care-back" to={registryReturn}>
          До робочого столу
        </Link>
        <h1>{registry.person}</h1>
        <p>Г.IX · {fmtDate(registry.occurred)} · {certificateTime(registry, true)}</p>
        <CareCertificates
          visit={registry}
          registryReturn={registryReturn}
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
