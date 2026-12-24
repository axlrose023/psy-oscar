import { useGuidance } from "../help/guidance-context.js";
import { GuideSlot } from "../help/Guidance.jsx";
import { dossierTopics } from "../help/guide-topics.js";
import { GuideTrigger } from "../help/Guide.jsx";
import { useProcessWorkspace } from "../lib/use-process-workspace.js";
import SelectionJournalButton from "./SelectionJournalButton.jsx";
import PersonProcess from "./PersonProcess.jsx";
import { recordActivation } from "../lib/record-activation.js";
import { useCallback, useEffect, useId, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { testing, users } from "../api/index.js";
import { ACTIVITY_TYPES, PPV_VERDICTS, PERSONNEL_CATEGORIES } from "../data.js";
import { fmtDate, fullName, shortName } from "../lib/people.js";
import { AttemptList } from "../pages/Questionnaires.jsx";
import AssignmentBlock from "./AssignmentBlock.jsx";
import DossierDynamics from "./DossierDynamics.jsx";
import Icon from "./Icon.jsx";
import PersonPortrait from "./PersonPortrait.jsx";
import { useClinicalWorkflow } from "../lib/clinical-workflow.jsx";
import DossierOverview from "./DossierOverview.jsx";

const activity = (value) =>
  ACTIVITY_TYPES.find((a) => a.value === value)?.label || value || "—";
const verdict = (value) =>
  PPV_VERDICTS.find((v) => v.value === value) || {
    label: value,
    color: "var(--text-faint)",
  };
import { AdaptationSection } from "./Adaptation.jsx";
import { RecoveryHistory } from "./Recovery.jsx";
import { CareHistory } from "./CareHistory.jsx";

const tabs = [
  ["overview", "Огляд"],
  ["care", "Супровід"],
  ["adaptation", "Адаптація"],
  ["attempts", "Тестування"],
  ["dynamics", "Динаміка"],
  ["results", "Результати"],
  ["interviews", "Бесіди"],
  ["certificates", "Довідки ППВ"],
  ["protocols", "Протоколи"],
  ["access", "Закріплення"],
];
export default function RespondentDossier(props) {
  const pilot = useProcessWorkspace(props.currentUser);
  const [detail, setDetail] = useState(null);
  if (pilot === null) return <p className="ef-loading" role="status">Відкриваємо КПС…</p>;
  const oldSection = props.activeTab && !["work","overview","history","access"].includes(props.activeTab);
  if (pilot && !oldSection && !detail) {
    return <PersonProcess {...props} openLegacy={section => {
      if (props.onTabChange) props.onTabChange(section);
      else setDetail(section);
    }} />;
  }
  return <LegacyDossier {...props} activeTab={(detail || props.activeTab) === "legacy-overview" ? "overview" : detail || props.activeTab}
    onTabChange={props.onTabChange || (detail ? setDetail : undefined)} onReturnToWork={pilot ? () => {
      setDetail(null); props.onTabChange?.("work");
    } : undefined} />;
}

function LegacyDossier({
  respondentId,
  onReturnToWork,
  currentUser,
  onClose,
  onOpenResult,
  onOpenSelection,
  onOpenEvent,
  onNewRecovery,
  calendarRevision = 0,
  onOpenInterview,
  onOpenCertificate,
  onOpenProtocol,
  onNewResult,
  onNewInterview,
  onNewCertificate,
  onNewProtocol,
  presentation = "drawer",
  activeTab,
  onTabChange,
}) {
  const tabsScope = useId();
  const { enabled: workspaceEnabled } = useClinicalWorkflow();
  const fullPage = presentation === "page";
  const navigate = useNavigate();
  const { state: dossierState } = useLocation();
  const [data, setData] = useState(null),
    [person, setPerson] = useState(null),
    [error, setError] = useState(""),
    [localTab, setLocalTab] = useState("overview");
  const tab = tabs.some(([id]) => id === activeTab) ? activeTab : localTab;
  const setTab = (value) => {
    setLocalTab(value);
    onTabChange?.(value);
  };
  const load = useCallback(() => {
    testing
      .dossier(respondentId, { limit: 20 })
      .then((d) => {
        setData(d);
        setError("");
      })
      .catch((e) => setError(e.message));
    users
      .get(respondentId)
      .then(setPerson)
      .catch(() => {});
  }, [respondentId]);
  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load, calendarRevision]);
  useEffect(() => {
    window.__dossierReload = load;
    return () => {
      window.__dossierReload = null;
    };
  }, [load]);
  const p = person || data?.respondent;
  const guidance = useGuidance();
  const returnTab = guidance?.run?.goal.id === "adapt" ? "adaptation"
    : guidance?.run?.goal.id === "test" ? "overview" : "care";
  function assign() {
    if (!data?.can_assign_questionnaires) {
      setTab("access");
      return;
    }
    if (!fullPage) onClose();
    navigate(`/questionnaires?respondent=${respondentId}&new=1`);
  }
  function sectionHeader(title, action) {
    return (
      <div className="dossier-section-heading">
        <h2>{title}</h2>
        {action && (
          <button className="btn ghost small" onClick={action}>
            <Icon name="plus" size={16} />
            Додати
          </button>
        )}
      </div>
    );
  }
  const results = data?.test_results || [],
    interviews = data?.interviews || [],
    certificates = data?.certificates || [],
    protocols = data?.protocols || [];
  const counts = data?.totals || {
    results: results.length, interviews: interviews.length,
    certificates: certificates.length, protocols: protocols.length,
  };
  return (
    <>
      {!fullPage && <div className="scrim" onClick={onClose} />}
      <aside
        className={`drawer dossier-drawer ${fullPage ? "dossier-full-page" : ""}`}
      >
        <div className="drawer-head">
          {onReturnToWork ? <button className="text-btn" onClick={onReturnToWork}><Icon name="arrow" size={15}/> До роботи з людиною</button>
            : <span className="drawer-title">Досьє респондента</span>}
          <GuideTrigger topic={dossierTopics[tab] || "people"} capabilities={{ testAssign: data?.can_assign_questionnaires,
            testingReport: data?.can_view_testing_report, summaryReport: data?.can_view_summary }} />
          {workspaceEnabled && !fullPage && (
            <button
              className="text-btn"
              onClick={() => {
                onClose();
                navigate(`/respondents/${respondentId}`);
              }}
            >
              Відкрити повністю <Icon name="chevron" size={16} />
            </button>
          )}
          <button
            data-guide="person.back"
            className="drawer-close"
            aria-label={fullPage ? "Повернутися до списку" : "Закрити досьє"}
            onClick={onClose}
          >
            {fullPage ? <Icon name="arrow" size={18} /> : "×"}
          </button>
        </div>
          <GuideSlot goals="person-new people" number={5} priority={25} enabled={!!data &&
            !!guidance?.run?.confirmed["person.create"] && guidance.run.records.person === respondentId}
            person={respondentId} action="Картку створено. Звірте прізвище й ім’я у відкритій картці." />
          <GuideSlot goals="people" number={4} person={respondentId} enabled={!!data}
            record="person" recordId={respondentId} bindRecord target="person.back"
            action="Звірте картку та натисніть кнопку повернення вгорі." expected="Залишиться попередній список." />
        {error && (
          <div className="ef-error" role="alert">
            {error}
          </div>
        )}
        {!data && !error && <p className="ef-loading">Завантаження досьє…</p>}
        {data && (
          <div className="dossier-layout">
            <aside className="dossier-identity">
              <PersonPortrait person={p} />
              <h2>{fullName(p) || p?.username}</h2>
              <p>{p?.military_rank || "Звання не вказано"}</p>
              {workspaceEnabled && <GuideSlot goals="person-report" number={4} person={respondentId} bindRecord record="person" recordId={respondentId}
                action={data.can_view_summary || data.can_view_testing_report ? "Виберіть доступний звіт у картці."
                  : "У цій картці звіт недоступний. Перевірте закріплення й доступ."} />}
              {workspaceEnabled && [ ["can_view_summary", "/report/summary", "Зведений звіт респондента"], ["can_view_testing_report","/report","Звіт за тестуванням"] ].filter(([key])=>data[key]).map(([key,path,label]) => (
                <button
                  key={key}
                  className="text-btn dossier-report-action"
                  onClick={() => {
                    if (!fullPage) onClose();
                    navigate(`/respondents/${respondentId}`+path,{state:{returnTo:`/respondents/${respondentId}?section=${encodeURIComponent(tab==="overview"?"legacy-overview":tab)}`,returnState:dossierState}});
                  }}
                >
                  {label} <Icon name="file" size={15} />
                </button>
              ))}
              {/* «Тестування» has its own button; the place stays so that the tabs do not move. */}
              <button
                className="btn primary"
                style={tab === "attempts" ? { visibility: "hidden" } : undefined}
                disabled={!data.can_assign_questionnaires}
                onClick={assign}
              >
                <Icon name="play" size={16} />
                Призначити тестування
              </button>
              {!data.can_assign_questionnaires && (
                <div>
                  <GuideSlot ambient={tab === "overview" || tab === "attempts"} goals="test" person={respondentId} enabled={tab !== "access"}
                    record="person" recordId={respondentId} bindRecord target="person.test-access" detailsTopic="people"
                    action="Відкрийте «Переглянути закріплення» і звірте чинний строк." />
                  <p className="hint">
                    Для призначення потрібне чинне закріплення психолога або
                    доступ адміністратора.{" "}
                    <button
                      className="table-link"
                      data-guide="person.test-access"
                      onClick={() => setTab("access")}
                    >
                      Переглянути закріплення
                    </button>
                  </p>
                </div>
              )}
              <dl>
                <div><dt>ІПН</dt><dd>{p?.tax_number || "Не вказано"}</dd></div>
                <div>
                  <dt>Дата народження</dt>
                  <dd>{fmtDate(p?.birth_date)}</dd>
                </div>
                <div>
                  <dt>Категорія</dt>
                  <dd>
                    {PERSONNEL_CATEGORIES.find(
                      (c) => c.value === p?.personnel_category,
                    )?.label || "Не вказано"}
                  </dd>
                </div>
                <div>
                  <dt>Підрозділ</dt>
                  <dd>{p?.department || "Не вказано"}</dd>
                </div>
                <div>
                  <dt>Телефон</dt>
                  <dd>{p?.phone || "Не вказано"}</dd>
                </div>
                {(!workspaceEnabled || currentUser?.role === "admin") && (
                  <div>
                    <dt>Логін</dt>
                    <dd>{p?.username || "—"}</dd>
                  </div>
                )}
              </dl>
            </aside>
            <div className="dossier-workspace">
              <GuideSlot ambient={tab === "overview"} goals="visit plan" number={3} person={respondentId} enabled={tab !== "care"}
                target="dossier.care" action="Відкрийте «Супровід» у досьє." />
              <GuideSlot goals="adapt" number={2} person={respondentId} enabled={tab !== "adaptation"}
                target="dossier.adaptation" action="Відкрийте «Адаптація» у досьє." />
              <div className="tabbar" id={tabsScope}>
                {tabs.map(([id, title]) => (
                  <button
                    className={`tab ${tab === id ? "active" : ""}`}
                    data-guide={"dossier." + id}
                    key={id}
                    onClick={() => setTab(id)}
                  >
                    {title}
                    {id === "results"
                      ? ` (${counts.results})`
                      : id === "interviews"
                        ? ` (${counts.interviews})`
                        : id === "certificates"
                          ? ` (${counts.certificates})`
                          : id === "protocols"
                            ? ` (${counts.protocols})`
                            : ""}
                  </button>
                ))}
              </div>
              <div className="drawer-body">
                {["care", "adaptation"].includes(tab) &&
                  !data.can_view_care && (
                    <section className="dossier-section-heading">
                      <div>
                        <h2>{tab === "care" ? "Супровід" : "Адаптація"}</h2>
                        <p className="hint">
                          {currentUser?.role === "admin"
                            ? "Для перегляду потрібен підтверджений клінічний доступ керівника."
                            : "Для перегляду потрібне чинне закріплення за напрямом ПсС. Якщо чинних закріплень ще немає, зверніться до керівника Центру."}
                        </p>
                        <GuideSlot goals="visit adapt plan" person={respondentId} priority={18} target="person.access"
                          step="people.access" detailsTopic="people" record="person" recordId={respondentId} bindRecord />
                        <button
                          type="button"
                          data-guide="person.access"
                          className="btn small"
                          onClick={() => setTab("access")}
                        >
                          Переглянути закріплення
                        </button>
                      </div>
                    </section>
                  )}
                {tab === "adaptation" && data.can_view_care && (
                  <AdaptationSection
                    key={respondentId}
                    revision={calendarRevision}
                    respondentId={respondentId}
                    onOpenEvent={onOpenEvent}
                  />
                )}
                {tab === "care" && data.can_view_care && (
                  <>
                    <CareHistory
                      key={respondentId}
                      revision={calendarRevision}
                      respondentId={respondentId}
                      onOpen={(id, subject = "visits") => {
                        if (!fullPage) onClose();
                        navigate(`/care/${subject}/${id}`, {
                          state: {
                            returnTo: `/respondents/${respondentId}?section=care`,
                            returnState: dossierState,
                          },
                        });
                      }}
                    />
                    <RecoveryHistory
                      key={"recovery" + respondentId}
                      revision={calendarRevision}
                      person={p}
                      id={respondentId}
                      onOpen={onOpenEvent}
                      onNew={onNewRecovery}
                    />
                  </>
                )}
                {tab === "overview" && (
                  <>
                    <h2>Психологічний супровід</h2>
                    {data.can_open_selection && onOpenSelection && (
                      <SelectionJournalButton respondentId={respondentId} section={tab} onOpen={onOpenSelection} />
                    )}
                    <p className="hint">
                      Призначення, результати обстежень і документи цієї людини
                      в одному досьє.
                    </p>
                    <div
                      className={`dossier-status ${data.ppv_locked ? "is-locked" : ""}`}
                    >
                      {data.last_certificate_date ? (
                        <>
                          <strong>
                            Остання довідка:{" "}
                            {fmtDate(data.last_certificate_date)}
                          </strong>
                          {data.last_certificate_verdict && <p
                            style={{
                              color: verdict(data.last_certificate_verdict)
                                .color,
                            }}
                          >
                            {verdict(data.last_certificate_verdict).label}
                          </p>}
                          <p>
                            {data.ppv_locked
                              ? `Висновок діє ще ${data.days_until_ppv_expiry} дн. Повторне ППВ потребує окремої підстави згідно з Інструкцією.`
                              : `Строк дії висновку завершився ${Math.abs(data.days_until_ppv_expiry)} дн. тому.`}
                          </p>
                        </>
                      ) : (
                        <>У КПС немає відомостей про чинну довідку ППВ.</>
                      )}
                    </div>
                    <div className="dossier-overview-cards">
                      {[
                        ["Результати тестів", counts.results, "results"],
                        ["Бесіди", counts.interviews, "interviews"],
                        ["Довідки ППВ", counts.certificates, "certificates"],
                        ["Протоколи", counts.protocols, "protocols"],
                      ].map(([title, count, id]) => (
                        <button key={id} onClick={() => setTab(id)}>
                          <strong>{count}</strong>
                          <span>{title}</span>
                          <Icon name="chevron" size={16} />
                        </button>
                      ))}
                    </div>
                    {workspaceEnabled && (
                      <DossierOverview
                        respondentId={respondentId}
                        data={data}
                        setTab={setTab}
                        onOpenResult={onOpenResult}
                        onOpenInterview={onOpenInterview}
                        onOpenCertificate={onOpenCertificate}
                        onOpenProtocol={onOpenProtocol}
                      />
                    )}
                    {!workspaceEnabled && (
                      <>
                        <h3>Останні результати</h3>
                        {results.length ? (
                          <div className="dossier-recent">
                            {results.slice(0, 5).map((r) => (
                              <button
                                key={r.id}
                                onClick={() => onOpenResult(r.id)}
                              >
                                <span>
                                  {r.methodic?.short_name || r.methodic?.name}
                                  <small>
                                    {fmtDate(r.test_date)} ·{" "}
                                    {activity(r.activity_type)}
                                  </small>
                                </span>
                                <Icon name="chevron" size={17} />
                              </button>
                            ))}
                          </div>
                        ) : (
                          <p className="hint">
                            Завершених обстежень поки немає.
                          </p>
                        )}
                      </>
                    )}
                    <div className="dossier-secondary-actions">
                      <button
                        className="btn ghost"
                        onClick={() => onNewInterview(respondentId)}
                      >
                        Додати бесіду
                      </button>
                      <button
                        className="btn ghost"
                        onClick={() => onNewResult(respondentId)}
                      >
                        Внести ручний результат
                      </button>
                    </div>
                  </>
                )}
                {tab === "attempts" && (
                  <>
                    <div className="dossier-section-heading">
                      <h2>Призначені тестування</h2>
                      <button
                        className="btn primary small"
                        disabled={!data.can_assign_questionnaires}
                        onClick={assign}
                      >
                        <Icon name="plus" size={16} />
                        Призначити
                      </button>
                    </div>
                    <AttemptList
                      respondentId={respondentId}
                      onOpen={fullPage ? undefined : onClose}
                    />
                  </>
                )}
                {tab === "dynamics" && (
                  <DossierDynamics
                    respondentId={respondentId}
                    onOpen={fullPage ? undefined : onClose}
                  />
                )}
                {counts[tab] > 20 && (
                  <div className="dossier-section-heading">
                    <span className="hint">Останні 20 із {counts[tab]}</span>
                    <button className="text-btn" onClick={() => {
                      if (!fullPage) onClose();
                      navigate(`/testing?tab=${tab}&respondent=${respondentId}`);
                    }}>Усі записи в журналі</button>
                  </div>
                )}
                {tab === "results" && (
                  <>
                    {sectionHeader("Результати тестування", () =>
                      onNewResult(respondentId),
                    )}
                    {!results.length ? (
                      <p className="qt-empty">Результатів поки немає.</p>
                    ) : (
                      <div className="qt-table-wrap">
                        <table className="tbl">
                          <thead>
                            <tr>
                              <th>Дата</th>
                              <th>Методика</th>
                              <th>Результати</th>
                              <th>Напрям</th>
                              <th>Психолог</th>
                            </tr>
                          </thead>
                          <tbody>
                            {results.map((r) => (
                              <tr
                                key={r.id}
                                {...recordActivation(
                                  r,
                                  (item) => onOpenResult(item.id),
                                  "Відкрити результат",
                                )}
                              >
                                <td>{fmtDate(r.test_date)}</td>
                                <td>
                                  <button
                                    className="table-link"
                                    onClick={() => onOpenResult(r.id)}
                                  >
                                    {r.methodic?.short_name || r.methodic?.name}
                                  </button>
                                </td>
                                <td>
                                  {r.attempt_id ? (
                                    <button
                                      className="table-link"
                                      onClick={() => onOpenResult(r.id)}
                                    >
                                      Шкали та достовірність
                                    </button>
                                  ) : r.scale_results ? (
                                    Object.entries(r.scale_results)
                                      .slice(0, 3)
                                      .map(([k, v]) => `${k}: ${v}`)
                                      .join(", ")
                                  ) : (
                                    r.result_text || "—"
                                  )}
                                  {!r.attempt_id && r.is_valid === false && (
                                    <small className="sub">
                                      Недостовірний результат
                                    </small>
                                  )}
                                </td>
                                <td>{activity(r.activity_type)}</td>
                                <td>{shortName(r.psychologist)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                )}
                {tab === "interviews" && (
                  <>
                    {sectionHeader("Психодіагностичні бесіди", () =>
                      onNewInterview(respondentId),
                    )}
                    {!interviews.length ? (
                      <p className="qt-empty">Бесід поки немає.</p>
                    ) : (
                      <div className="qt-table-wrap">
                        <table className="tbl">
                          <thead>
                            <tr>
                              <th>Дата</th>
                              <th>Напрям</th>
                              <th>Висновок</th>
                              <th>Психолог</th>
                            </tr>
                          </thead>
                          <tbody>
                            {interviews.map((iv) => (
                              <tr
                                key={iv.id}
                                {...recordActivation(
                                  iv,
                                  (item) => onOpenInterview(item.id),
                                  "Відкрити бесіду",
                                )}
                              >
                                <td>
                                  <button
                                    className="table-link"
                                    onClick={() => onOpenInterview(iv.id)}
                                  >
                                    {fmtDate(iv.interview_date)}
                                  </button>
                                </td>
                                <td>{activity(iv.activity_type)}</td>
                                <td>
                                  {iv.conclusion?.slice(0, 120) || "Не внесено"}
                                </td>
                                <td>{shortName(iv.psychologist)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                )}
                {tab === "certificates" && (
                  <>
                    {data.can_open_selection && onOpenSelection && (
                      <SelectionJournalButton respondentId={respondentId} section={tab} onOpen={onOpenSelection} />
                    )}
                    {sectionHeader("Довідки про результати ППВ", () =>
                      onNewCertificate(respondentId),
                    )}
                    {!certificates.length ? (
                      <p className="qt-empty">Довідок поки немає.</p>
                    ) : (
                      <div className="qt-table-wrap">
                        <table className="tbl">
                          <thead>
                            <tr>
                              <th>Дата</th>
                              <th>Висновок</th>
                              <th>Вид діяльності</th>
                              <th>Психолог</th>
                            </tr>
                          </thead>
                          <tbody>
                            {certificates.map((c) => (
                              <tr
                                key={c.id}
                                {...recordActivation(
                                  c,
                                  (item) => onOpenCertificate(item.id),
                                  "Відкрити довідку",
                                )}
                              >
                                <td>
                                  <button
                                    className="table-link"
                                    onClick={() => onOpenCertificate(c.id)}
                                  >
                                    {fmtDate(c.certificate_date)}
                                  </button>
                                </td>
                                <td style={{ color: verdict(c.verdict).color }}>
                                  {verdict(c.verdict).label}
                                  {c.is_repeat && (
                                    <small className="sub">Повторне ППВ</small>
                                  )}
                                </td>
                                <td>{c.recommended_activity || "—"}</td>
                                <td>{shortName(c.psychologist)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                )}
                {tab === "protocols" && (
                  <>
                    {sectionHeader("Протоколи ППВ", () =>
                      onNewProtocol(respondentId),
                    )}
                    {!protocols.length ? (
                      <p className="qt-empty">Протоколів поки немає.</p>
                    ) : (
                      <div className="qt-table-wrap">
                        <table className="tbl">
                          <thead>
                            <tr>
                              <th>Дата</th>
                              <th>Матеріали</th>
                              <th>Аудіо/відео</th>
                              <th>Психолог</th>
                            </tr>
                          </thead>
                          <tbody>
                            {protocols.map((pr) => (
                              <tr
                                key={pr.id}
                                {...recordActivation(
                                  pr,
                                  (item) => onOpenProtocol(item.id),
                                  "Відкрити протокол",
                                )}
                              >
                                <td>
                                  <button
                                    className="table-link"
                                    onClick={() => onOpenProtocol(pr.id)}
                                  >
                                    {fmtDate(pr.protocol_date)}
                                  </button>
                                </td>
                                <td>
                                  {
                                    Object.values(pr.items || {}).filter(
                                      (i) => i.present,
                                    ).length
                                  }{" "}
                                  із 9
                                </td>
                                <td>{pr.media_file_name || "—"}</td>
                                <td>{shortName(pr.psychologist)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                )}
                {tab === "access" && (
                  <>
                    <h2>Закріплення психологів</h2>
                    <p className="hint">
                      Поточні закріплення за напрямами, строки та історія.
                      Доступ до автоматичних результатів перевіряється сервером.
                    </p>
                    <AssignmentBlock
                      key={respondentId}
                      respondentId={respondentId}
                      currentUser={currentUser}
                      workTabScope={tabsScope}
                      returnTarget={"dossier." + returnTab}
                      returnLabel={tabs.find(([id]) => id === returnTab)?.[1]}
                    />
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </aside>
    </>
  );
}
