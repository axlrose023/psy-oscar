import { reviewLabels, specialistStatus } from "../lib/test-labels.js";
import { goals } from "../help/guidance.js";
import { useGuidance } from "../help/guidance-context.js";
import { useGuidanceAction } from "../help/guidance-context.js";
import { GuideSlot } from "../help/Guidance.jsx";
import CaseLink from "../components/CaseLink.jsx";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { handoffOrigin, supervised, testing, workflow } from "../api/index.js";
import { ACTIVITY_TYPES, PPV_VERDICTS } from "../data.js";
import { safeReturn } from "../lib/clinical-workflow.jsx";
import { screeningReturn } from "../lib/planning-calendar.js";
import { fmtDate } from "../lib/people.js";
import Icon from "../components/Icon.jsx";
import ConfirmDialog from "../components/ConfirmDialog.jsx";
import UnsavedNavigationGuard from "../components/UnsavedNavigationGuard.jsx";

const statuses = {
  assigned: "Призначено",
  in_progress: "Проходиться",
  scored: "Завершено",
  cancelled: "Скасовано",
};
const materialKinds = [
  [
    "interview",
    "Бесіда",
    "interviews",
    "interview_date",
    "onOpenInterview",
    "onNewInterview",
  ],
  [
    "certificate",
    "Довідка ППВ",
    "certificates",
    "certificate_date",
    "onOpenCertificate",
    "onNewCertificate",
  ],
  [
    "protocol",
    "Протокол ППВ",
    "protocols",
    "protocol_date",
    "onOpenProtocol",
    "onNewProtocol",
  ],
];
export default function AssessmentPage({ actions }) {
  const guidance = useGuidance();
  const guidanceAction = useGuidanceAction();
  const { id } = useParams(),
    navigate = useNavigate(),
    location = useLocation();
  const [data, setData] = useState(null),
    [dossier, setDossier] = useState(null),
    [error, setError] = useState(""),
    [materialError, setMaterialError] = useState(""),
    [conclusion, setConclusion] = useState(""),
    [materials, setMaterials] = useState({}),
    [busy, setBusy] = useState(false),
    [launch, setLaunch] = useState(false),
    [saved, setSaved] = useState(false);
  const dirty =
    !!data &&
    (conclusion !== (data.conclusion || "") ||
      JSON.stringify(materials) !== JSON.stringify(data.materials || {}));
  const dirtyRef = useRef(false);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);
  const load = useCallback(async () => {
    try {
      const result = await workflow.assessment(id);
      if (!dirtyRef.current) {
        setData(result);
        setConclusion(result.conclusion || "");
        setMaterials(result.materials || {});
      }
      setError("");
      if (result.can_link_materials === false) { setDossier(null); setMaterialError(""); return; }
      try {
        setDossier(await testing.dossier(result.respondent_id));
        setMaterialError("");
      } catch (e) {
        setMaterialError(e.message);
      }
    } catch (e) {
      setError(e.message);
    }
  }, [id]);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      if (active) load();
    }, 0);
    window.__assessmentReload = load;
    return () => {
      active = false;
      clearTimeout(timer);
      if (window.__assessmentReload === load) delete window.__assessmentReload;
    };
  }, [load]);
  async function save(e) {
    const confirm = guidanceAction("assessment.review");
    e.preventDefault();
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      const d = await workflow.updateAssessment(id, {
        revision: data.revision,
        conclusion: conclusion.trim() || null,
        materials,
      });
      if (d.conclusion) confirm({ assessment: id, person: d.respondent_id });
      setData(d);
      setConclusion(d.conclusion || "");
      setMaterials(d.materials || {});
      setSaved(true);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function start() {
    setBusy(true);
    setError("");
    try {
      await supervised.launch(
        data.next_attempt_id,
        handoffOrigin(location.state, data.care_visit_id),
      );
    } catch (e) {
      setError(e.message);
      setLaunch(false);
      if (e.status === 409) {
        try {
          const current = await workflow.assessment(id);
          setData(current);
          setConclusion(current.conclusion || "");
          setMaterials(current.materials || {});
          setError(current.next_attempt_id
            ? "Стан набору оновився. Відкрийте поточну методику."
            : "Стан набору оновився. Перегляньте методики та збережені результати.");
        } catch (refreshError) {
          setError(refreshError.message);
          setData(null);
        }
      }
      setBusy(false);
    }
  }
  const completed = data?.completed === data?.total;
  const origin = safeReturn(location.state?.returnTo, null);
  const returnState = location.state?.returnState;
  const nextMethodic = data?.items.find((item) => item.id === data.next_attempt_id);
  const toScreening = !!returnState?.reopenEvent?.testPerson || (!origin && !!data?.screening_source);
  function back() {
    if (toScreening) {
      navigate(origin || "/planning?activity=screening", {
        state: screeningReturn(data?.screening_source, returnState, data?.completed > 0,
          data?.items.findLast((item) => item.status === "scored")?.id),
      });
      return;
    }
    navigate(origin || (data?.care_visit_id
      ? `/care/visits/${data.care_visit_id}`
      : data ? `/respondents/${data.respondent_id}` : "/questionnaires"), { state: returnState });
  }
  return (
    <div className="page assessment-page">
      <CaseLink kind="assessment" id={id}/>
      <UnsavedNavigationGuard when={dirty} />
      <button
        className="btn ghost workspace-back"
        onClick={back}
      >
        <Icon name="arrow" size={16} />
        {toScreening && data?.screening_source ? "До заходу" : location.state?.fromReport ? "До звіту"
          : !origin && data?.care_visit_id ? "До прийому" : "Повернутися"}
      </button>
      {error && (
        <p role="alert" className="ef-error">
          {error}{" "}
          {!data && (
            <button className="text-btn" onClick={load}>
              Повторити
            </button>
          )}
        </p>
      )}
      {!data && !error && <p role="status">Завантаження обстеження…</p>}
      {data && (
        <>
          {!data.care_visit_id && !data.screening_source && completed && !guidance?.run && guidance && (
            <button type="button" className="btn ghost small" onClick={() => guidance.start(
              goals.find((goal) => goal.id === "test"), { assessment: id, person: data.respondent_id },
            )}>Продовжити настанову з оцінки</button>
          )}
          <GuideSlot ambient goals="test" number={null} detailsTopic="handoff" enabled={!launch && !!data.next_attempt_id}
            record="assessment" recordId={id} person={data.respondent_id} bindRecord target="assessment.launch"
            action="Звірте людину й перелік тестів. Відкрийте обстеження й підтвердьте «Передати екран». Віддайте пристрій після появи інструкції або запитання." />
          <GuideSlot ambient goals="test" detailsTopic="results" number={null}
            enabled={!completed && !data.next_attempt_id} record="assessment" recordId={id}
            action={data.completed > 0 ? "Перегляньте збережені результати методик цього набору." : "Набір скасовано. Перегляньте його стан і склад."} />
          <div className="workspace-page-heading">
            <div>
              <span className="workspace-eyebrow">
                {ACTIVITY_TYPES.find((a) => a.value === data.activity_type)
                  ?.label || data.activity_type}{" "}
                · {fmtDate(data.created_at?.slice(0, 10))}
              </span>
              <h1>{data.name}</h1>
              <button
                className="table-link"
                onClick={() =>
                  navigate(`/respondents/${data.respondent_id}`, {
                    state: { returnTo: location.pathname, returnState:location.state },
                  })
                }
              >
                {data.respondent_name}
              </button>
            </div>
            {data.next_attempt_id && (
              <button
                className="btn primary"
                disabled={busy || dirty}
                data-guide="assessment.launch" onClick={() => setLaunch(true)}
              >
                <Icon name="play" size={17} />
                {data.status === "assigned"
                  ? "Розпочати обстеження"
                  : "Продовжити обстеження"}
              </button>
            )}
          </div>
          <div className="assessment-summary">
            <div>
              <strong>
                {data.completed} <span>/ {data.total}</span>
              </strong>
              <span>методик завершено</span>
            </div>
            <div>
              <strong>
                {completed
                  ? "Методики завершено"
                  : data.status === "interrupted"
                    ? "Є скасована методика"
                    : data.status === "cancelled"
                      ? "Обстеження скасовано"
                      : data.status === "assigned"
                        ? "Обстеження призначено"
                        : "Обстеження триває"}
              </strong>
              {nextMethodic && <span>Поточна методика · {nextMethodic.title}</span>}
              <span>
                {data.conclusion
                  ? "Підсумок психолога збережено"
                  : "Підсумок психолога ще не внесено"}
              </span>
            </div>
          </div>
          <section className="workspace-panel">
            <div className="workspace-section-head">
              <h2>Методики обстеження</h2>
              <span className="hint">Результат кожної зберігається окремо</span>
            </div>
            <ol className="assessment-attempts">
              {data.items.map((a, i) => (
                <li key={a.id}>
                  <span className="assessment-position">{i + 1}</span>
                  <div>
                    <strong>{a.title}</strong>
                    <small>
                      {a.answered} / {a.total} відповідей
                      {a.status === "scored"
                        ? ` · ${reviewLabels[specialistStatus(a)]}`
                        : ""}
                    </small>
                  </div>
                  <span className={`qt-status qt-status-${a.status}`}>
                    {statuses[a.status]}
                  </span>
                  <button
                    className="btn ghost small"
                    onClick={() =>
                      navigate(`/questionnaires/${a.id}`, {
                        state: { returnTo: location.pathname, returnState:location.state },
                      })
                    }
                  >
                    {a.status === "scored" ? "Результат" : "Переглянути"}
                  </button>
                </li>
              ))}
            </ol>
          </section>
          <form onSubmit={save} className="assessment-record-form">
            {data.can_link_materials !== false && <section className="workspace-panel">
              <div className="workspace-section-head">
                <div>
                  <h2>Матеріали обстеження</h2>
                  <p className="hint">
                    Оберіть записи, які стосуються саме цього обстеження.
                  </p>
                </div>
              </div>
              {materialError ? (
                <p className="ef-error" role="alert">
                  {materialError}{" "}
                  <button className="text-btn" onClick={load}>
                    Повторити
                  </button>
                </p>
              ) : !dossier ? (
                <p role="status">Завантаження матеріалів…</p>
              ) : (
                <div className="assessment-materials">
                  {materialKinds.map(
                    ([key, label, list, date, open, create]) => (
                      <div key={key} className="assessment-material-row">
                        <label className="field">
                          <span className="field-label">{label}</span>
                          <select
                            name={`assessment_${key}`}
                            className="select"
                            disabled={busy}
                            value={materials[key] || ""}
                            onChange={(e) => {
                              setSaved(false);
                              setMaterials((old) => {
                                const next = { ...old };
                                if (e.target.value) next[key] = e.target.value;
                                else delete next[key];
                                return next;
                              });
                            }}
                          >
                            <option value="">Не обрано</option>
                            {dossier[list].map((item) => (
                              <option key={item.id} value={item.id}>
                                {fmtDate(item[date])} ·{" "}
                                {item.psychologist?.last_name || "Психолог"}
                                {key === "certificate"
                                  ? ` · ${PPV_VERDICTS.find((v) => v.value === item.verdict)?.label || "Висновок у довідці"}`
                                  : ""}
                              </option>
                            ))}
                          </select>
                        </label>
                        {materials[key] && (
                          <button
                            type="button"
                            className="btn ghost small"
                            onClick={() => actions[open](materials[key])}
                          >
                            Відкрити
                          </button>
                        )}
                        <button
                          type="button"
                          className="text-btn"
                          onClick={() => actions[create](data.respondent_id)}
                        >
                          <Icon name="plus" size={15} />
                          Додати
                        </button>
                      </div>
                    ),
                  )}
                </div>
              )}
              <p className="hint">
                Вибір документів зберігає зв’язки. Комплектність протоколу
                перевіряється в самому документі.
              </p>
            </section>}
            <section className="workspace-panel">
              <GuideSlot ambient goals="test" number={5} enabled={completed} record="assessment" recordId={id}
                person={data.respondent_id} bindRecord target={dirty ? "assessment.save" : undefined}
                action={!dirty && (data.conclusion || saved) ? "Підсумок збережено. За потреби відкрийте результати окремих методик."
                  : "Перевірте результати методик. Внесіть власний підсумок і натисніть «Зберегти»."} />
              <label className="field">
                <span className="workspace-field-heading">
                  Підсумок психолога
                </span>
                <span className="hint">
                  Загальний підсумок цього обстеження. Висновки окремих методик
                  залишаються в їхніх результатах.
                </span>
                <textarea
                  name="assessment_conclusion"
                  className="textarea"
                  rows={6}
                  maxLength={5000}
                  disabled={busy}
                  value={conclusion}
                  onChange={(e) => {
                    setConclusion(e.target.value);
                    setSaved(false);
                  }}
                />
                <small className="hint">{conclusion.length} / 5000</small>
              </label>
              <div className="workspace-form-footer">
                <span className="hint" role="status">
                  {saved
                    ? "Матеріали та підсумок збережено."
                    : dirty
                      ? "Є незбережені зміни"
                      : ""}
                </span>
                <button data-guide="assessment.save" className="btn primary" disabled={!dirty || busy}>
                  {busy ? "Зберігаємо…" : "Зберегти"}
                </button>
              </div>
            </section>
          </form>
        </>
      )}
      {launch && (
        <ConfirmDialog
          title="Передати екран респонденту?"
          message={`${data.respondent_name}. Методики відкриватимуться послідовно. Віддайте пристрій, коли відкриється інструкція або запитання. Для повернення до кабінету потрібен ваш пароль.`}
          confirmText="Передати екран"
          disabled={busy}
          onCancel={() => setLaunch(false)}
          onConfirm={start}
        />
      )}
    </div>
  );
}
