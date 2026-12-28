import { useReadKey } from "../hooks/useListView.js";
import FilterLoading from "./FilterLoading.jsx";
import StableResults from "./StableResults.jsx";
import LoadError from "./LoadError.jsx";
import { useGuidance } from "../help/guidance-context.js";
import { GuideSlot } from "../help/Guidance.jsx";
import { GuideTrigger } from "../help/Guide.jsx";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { testing, users } from "../api/index.js";
import { fmtDate, fullName } from "../lib/people.js";
import { focusElsewhere, useOpenedRow, useRetryFocus } from "../lib/focus.js";
import { accessUnchanged, readErrorMessage } from "../lib/request-errors.js";
import PersonPortrait from "./PersonPortrait.jsx";
import { adaptationStagePath } from "../lib/clinical-workflow.jsx";
import { PERSONNEL_CATEGORIES } from "../data.js";
import { RespondentForm } from "../pages/Respondents.jsx";
import AssignmentBlock from "./AssignmentBlock.jsx";
import { AppointmentForm } from "./CareHistory.jsx";
import DateField from "./DateField.jsx";
import SelectionJournalButton from "./SelectionJournalButton.jsx";
import Icon from "./Icon.jsx";

const sections = {
  work: "Робота з людиною",
  history: "Історія",
  access: "Дані та закріплення",
};
const directions = {
  pss: "Психологічний супровід",
  ppv: "Професійно-психологічний відбір",
  ppsp: "Професійно-психологічна підготовка",
};
const kinds = {
  visit: "Прийом",
  plan: "План допомоги",
  case: "Справа ППВ",
  stage: "Етап адаптації",
  event: "Захід",
  assessment: "Обстеження",
  attempt: "Тестування",
  result: "Результат методики",
  interview: "Бесіда",
  certificate: "Довідка ППВ",
  protocol: "Протокол ППВ",
};
const statuses = {
  interrupted: "Є скасована методика",
  awaiting_review: "Очікує висновку",
  unknown: "Дату не визначено",
  provisional: "Орієнтовний строк",
  due: "У межах строку",
  future: "Заплановано",
  planned: "Заплановано",
  draft: "Чернетка",
  completed: "Завершено",
  overdue: "Прострочено",
  postponed: "Перенесено",
  cancelled: "Скасовано",
  active: "Триває",
  open: "Відкрито",
  paused: "Призупинено",
  closed: "Закрито",
  refused: "Відмова",
  declined: "Відмова",
  assigned: "Призначено",
  in_progress: "Триває",
  scored: "Є результат",
  recorded: "Оформлено",
  expired: "Строк минув",
};
const tools = {
  "legacy-overview": "Огляд картки",
  attempts: "Тестування",
  results: "Результати методик",
  dynamics: "Динаміка",
  interviews: "Бесіди",
  certificates: "Довідки ППВ",
  protocols: "Протоколи",
  adaptation: "Адаптація",
  care: "Журнал супроводу",
};

function group(direction) {
  return ["ppv", "ppsp"].includes(direction) ? direction : "pss";
}

const recordKey = (row) => row.kind + row.id;

export default function PersonProcess({
  respondentId,
  currentUser,
  presentation,
  activeTab,
  onTabChange,
  onClose,
  openLegacy,
  onOpenEvent,
  onOpenSelection,
  onPlanEvent,
  onOpenResult,
  onOpenInterview,
  onOpenCertificate,
  onOpenProtocol,
  calendarRevision,
}) {
  const workScope = useId();
  const navigate = useNavigate(),
    location = useLocation();
  const full = presentation === "page";
  const [localSection, setLocalSection] = useState("work"),
    section = sections[activeTab] ? activeTab : localSection;
  const guidance = useGuidance();
  const [person, setPerson] = useState(null),
    [personError, setPersonError] = useState("");
  const [adding, setAdding] = useState(false),
    [refresh, setRefresh] = useState(0);
  const [filters, setFilters] = useState(() =>
    Object.fromEntries(
      [...new URLSearchParams(location.search)].filter(([k]) =>
        ["kind", "direction", "from", "to"].includes(k),
      ),
    ),
  );
  const [page, setPage] = useState(null),
    [failure, setFailure] = useState(null),
    [moreError, setMoreError] = useState(null),
    [loadingMore, setLoadingMore] = useState(false);
  const [editingPerson, setEditingPerson] = useState(false),
    [history, setHistory] = useState(null);
  const facts = history?.person === respondentId ? history.rows : [];
  const factsError = section === "access" && history?.person === respondentId ? history.error : "";
  useEffect(() => {
    if (section !== "access") return;
    let live = true;
    users
      .categoryFacts(respondentId)
      .then((v) => {
        if (live) setHistory({ person: respondentId, rows: v });
      })
      .catch((e) => {
        if (live) setHistory({ person: respondentId, rows: [], error: e.message });
      });
    return () => {
      live = false;
    };
  }, [section, respondentId, refresh]);
  const run = useRef(0);
  const requestKey = useReadKey(JSON.stringify([
    section,
    filters,
    respondentId,
    refresh,
    calendarRevision,
  ]));
  const select = (key) => {
    setAdding(false);
    setLocalSection(key);
    onTabChange?.(key);
  };
  useEffect(() => {
    let active = true;
    users
      .get(respondentId)
      .then((p) => {
        if (!active) return;
        setPerson(p);
        setPersonError("");
      })
      .catch((e) => {
        if (!active) return;
        if (!accessUnchanged(e)) setPerson(null);
        setPersonError(e.message);
      });
    return () => {
      active = false;
    };
  }, [respondentId, refresh]);
  useEffect(() => {
    let live = true;
    const current = ++run.current;
    if (section === "access") return;
    const fetch = section === "history" ? testing.history : testing.work;
    fetch(respondentId, section === "history" ? filters : {})
      .then((v) => {
        if (live && current === run.current) {
          setPage({ ...v, requestKey, respondentId, section });
          setFailure(null);
        }
      })
      .catch((e) => {
        if (!live || current !== run.current) return;
        if (!accessUnchanged(e)) setPage(null);
        setFailure({ key: requestKey, message: readErrorMessage(e) });
      });
    return () => {
      live = false;
    };
  }, [section, filters, respondentId, requestKey]);

  const data = page?.requestKey === requestKey ? page : null;
  const error = failure?.key === requestKey ? failure.message : "";
  // Keep the action area in place while the same person's history is filtered.
  const accessData = section !== "access" && (data || (!error && page?.respondentId === respondentId ? page : null));
  const workspace = useRef(null);
  const heading = useRef(null);
  const focusAfterRetry = useRetryFocus(!!person && !personError && !factsError, () => heading.current);
  const [openedRecord, rememberOpened] = useOpenedRow();
  const returnedCase = location.state?.focusSelectionCase;
  const returnedTo = openedRecord || (returnedCase && "case" + returnedCase);
  const focusedRecord = useRef(null);
  const focusRecord = useCallback((keys, control) => {
    const results = workspace.current?.querySelector(".person-results");
    if (!results || focusElsewhere(results, control)) return;
    const row = Array.from(results.querySelectorAll("[data-record]")).find((node) => keys.includes(node.dataset.record));
    if (row) row.focus();
    else results.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!returnedTo) focusedRecord.current = null;
    else if (data && !focusedRecord.current) {
      focusedRecord.current = returnedTo;
      focusRecord([returnedTo]);
    }
  }, [data, returnedTo, focusRecord]);
  // The last portion takes its button away, so go on from the first record it has brought.
  const moreButton = useRef(null);
  const lastPortion = useRef(null);
  useLayoutEffect(() => {
    if (!lastPortion.current) return;
    focusRecord(lastPortion.current.keys, lastPortion.current.button);
    lastPortion.current = null;
  }, [page, focusRecord]);
  async function more() {
    if (!data?.next || loadingMore) return;
    setLoadingMore(true);
    setMoreError(null);
    const current = run.current;
    try {
      const v = await (section === "history" ? testing.history : testing.work)(
        respondentId,
        { ...(section === "history" ? filters : {}), cursor: data.next },
      );
      if (current === run.current) {
        if (!v.next) lastPortion.current = { keys: v.items.map(recordKey), button: moreButton.current };
        setPage({ ...v, requestKey, respondentId, section, items: [...data.items, ...v.items] });
      }
    } catch (e) {
      if (current !== run.current) return;
      if (accessUnchanged(e)) setMoreError({ key: requestKey, message: e.message });
      else {
        lastPortion.current = { keys: [], button: moreButton.current };
        setPage(null);
        setFailure({ key: requestKey, message: readErrorMessage(e) });
      }
    } finally {
      setLoadingMore(false);
    }
  }
  function filter(key, value) {
    const next = { ...filters, [key]: value };
    setFilters(next);
    if (full) {
      const p = new URLSearchParams({ section: "history" });
      Object.entries(next).forEach(([k, v]) => {
        if (v) p.set(k, v);
      });
      navigate(
        { pathname: location.pathname, search: p.toString() },
        { replace: true, preventScrollReset: true, state: location.state },
      );
    }
  }
  function go(path) {
    if (!full) onClose();
    const back = full
      ? location.pathname + location.search
      : "/respondents/" + respondentId;
    navigate(path, { state: { returnTo: back, returnState: location.state } });
  }
  function recordPath(row) {
    if (row.kind === "stage")
      return adaptationStagePath(row.context, row.id);
    const paths = {
      visit: "/care/visits/",
      plan: "/care/plans/",
      case: "/selection/",
      attempt: "/questionnaires/",
      assessment: "/assessments/",
    };
    return paths[row.kind] && paths[row.kind] + row.id;
  }
  function records(items) {
    const drawers = {
      result: onOpenResult,
      interview: onOpenInterview,
      certificate: onOpenCertificate,
      protocol: onOpenProtocol,
      event: onOpenEvent,
    };
    const back = full
      ? location.pathname + location.search
      : "/respondents/" + respondentId;
    const caseParams = new URLSearchParams(location.search);
    if (!full) {
      caseParams.set("dossier", respondentId);
      caseParams.set("dossierSection", section);
      for (const [key, value] of Object.entries(filters)) {
        if (value) caseParams.set(key, value);
        else caseParams.delete(key);
      }
    }
    const caseBack = full ? back : location.pathname + "?" + caseParams;
    return (
      <ul className="person-records">
        {items.map((row) => {
          const path = recordPath(row);
          const content = (
            <>
              <span>
                <strong>{row.kind === "event" && row.direction === "screening" ? "Скринінг" : row.title}</strong>
                <small>
                  {row.day ? fmtDate(row.day) : "Дату не визначено"}
                  {["visit", "event"].includes(row.kind) && row.context
                    ? " · " + row.context.slice(0, 5)
                    : ""}
                  {row.responsible && " · " + row.responsible}
                </small>
              </span>
              <span className="person-record-state">
                {statuses[row.state] || row.state}
              </span>
              <Icon name="chevron" size={16} />
            </>
          );
          return (
            <li key={recordKey(row)}>
              {path ? (
                <Link
                  className="person-record"
                  to={path}
                  state={row.kind === "case" ? {
                    returnTo: caseBack,
                    returnState: { ...location.state, focusSelectionCase: row.id },
                  } : { returnTo: back, returnState: location.state }}
                  data-record={recordKey(row)}
                  onClick={full ? () => rememberOpened(recordKey(row)) : onClose}
                >
                  {content}
                </Link>
              ) : (
                <button
                  className="person-record"
                  data-record={recordKey(row)}
                  type="button"
                  onClick={() => drawers[row.kind]?.(row.id)}
                >
                  {content}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <>
      {!full && <div className="scrim" onClick={onClose} />}
      <section
        ref={workspace}
        className={
          full ? "page person-process" : "drawer dossier-drawer person-process"
        }
      >
        <GuideSlot goals="person-new people" number={5} priority={25} enabled={!!person &&
          !!guidance?.run?.confirmed["person.create"] && guidance.run.records.person === respondentId}
          person={respondentId} action="Картку створено. Звірте прізвище й ім’я у відкритій картці." />
        <GuideSlot goals="people" number={4} person={respondentId} enabled={!!person}
          record="person" recordId={respondentId} bindRecord target="person.back"
          action={full ? "Звірте картку й натисніть «До списку»." : "Звірте картку й натисніть «Закрити»."}
          expected="Ви повернетеся до попереднього списку." />
        <header className="person-process-heading">
          <div className="person-heading-identity">
            {person && <PersonPortrait person={person} />}
            <div>
            <small>Картка психологічного супроводу</small>
            <h1 ref={heading} tabIndex={-1}>{person ? fullName(person) || person.username : "КПС"}</h1>
            {person && <div className="person-heading-facts">
              {person.military_rank && <span>{person.military_rank}</span>}
              {person.department && <span>{person.department}</span>}
              {person.birth_date && <span>Дата народження {fmtDate(person.birth_date)}</span>}
              <span>{person.tax_number ? `ІПН ${person.tax_number}` : "ІПН не вказано"}</span>
              {person.is_archived && <strong>Архівна картка</strong>}
            </div>}
            </div>
          </div>
          <div className="care-actions">
            {!full && <GuideTrigger topic={section === "work" ? "visit" : "people"} capabilities={{ startVisit: data?.can_start_visit }} />}
            <button data-guide="person.back" className="btn ghost small" onClick={onClose}>
              {full ? "До списку" : "Закрити"}
            </button>
          </div>
        </header>
        {(personError || factsError) && <LoadError message={personError || factsError} onRetry={() => { focusAfterRetry(); setRefresh((n) => n + 1); }} />}
        <nav id={workScope + "-tabs"} className="person-section-tabs" aria-label="Розділи КПС">
          {Object.entries(sections).map(([k, label]) => (
            <button
              key={k}
              type="button"
              data-guide={k === "work" ? "person.work" : undefined}
              aria-current={section === k ? "page" : undefined}
              onClick={() => select(k)}
            >
              {label}
            </button>
          ))}
        </nav>
        {!!person && data && !data.can_view_summary && !data.can_view_testing_report && (
          <GuideSlot goals="person-report" number={4} person={respondentId} bindRecord record="person" recordId={respondentId}
            action="У цій картці звіт недоступний. Перевірте закріплення й доступ до даних людини." />
        )}
        {(accessData?.can_view_summary || accessData?.can_view_testing_report) && (
          <nav className="care-actions" aria-label="Звіти про людину">
            <GuideSlot goals="person-report" number={4} person={respondentId} bindRecord record="person" recordId={respondentId}
              enabled={!!data} target={accessData.can_view_testing_report ? "report.testing" : "report.summary"}
              action={accessData.can_view_testing_report && accessData.can_view_summary ? "Оберіть «Звіт за тестуванням» або «Зведений звіт респондента»."
                : accessData.can_view_testing_report ? "Натисніть «Звіт за тестуванням»." : "Натисніть «Зведений звіт респондента»."} />
            {accessData.can_view_summary && (
              <button
                data-guide="report.summary" className="text-btn" disabled={!data}
                onClick={() =>
                  go("/respondents/" + respondentId + "/report/summary")
                }
              >
                Зведений звіт респондента
              </button>
            )}
            {accessData.can_view_testing_report && (
              <button
                data-guide="report.testing" className="text-btn" disabled={!data}
                onClick={() => go("/respondents/" + respondentId + "/report")}
              >
                Звіт за тестуванням
              </button>
            )}
          </nav>
        )}
        {section === "work" && accessData?.can_open_selection && onOpenSelection && (
          <div className="care-actions">
            <SelectionJournalButton respondentId={respondentId} section={section} disabled={!data} onOpen={onOpenSelection} />
          </div>
        )}
        {section === "access" ? (
          <div className="care-stack">
            {person && (
              <dl className="person-data">
                <div><dt>ІПН</dt><dd>{person.tax_number || "Не вказано"}</dd></div>
                <div><dt>Дата народження</dt><dd>{fmtDate(person.birth_date)}</dd></div>
                <div><dt>Звання</dt><dd>{person.military_rank || "Не вказано"}</dd></div>
                <div>
                  <dt>Категорія</dt>
                  <dd>
                    {PERSONNEL_CATEGORIES.find(
                      (c) => c.value === person.personnel_category,
                    )?.label || "Не вказано"}
                  </dd>
                </div>
                {person.personnel_category === "family" && (
                  <div>
                    <dt>Родинний зв’язок</dt>
                    <dd>{person.family_relation || "Не вказано"}</dd>
                  </div>
                )}
                <div>
                  <dt>Підрозділ</dt>
                  <dd>{person.department || "Не вказано"}</dd>
                </div>
                <div>
                  <dt>Телефон</dt>
                  <dd>{person.phone || "Не вказано"}</dd>
                </div>
              </dl>
            )}
            {person?.can_edit_respondent && (
              <div className="care-actions">
                <button
                  className="btn ghost small"
                  onClick={() => setEditingPerson(true)}
                >
                  Уточнити дані КПС
                </button>
              </div>
            )}
            {person && !person.can_edit_respondent && !person.is_archived && (
              <p className="hint">Для уточнення даних КПС потрібне чинне закріплення.</p>
            )}
            {facts.length > 0 && (
              <details className="care-card">
                <summary>Історія категорії</summary>
                {facts.map((f) => (
                  <p key={f.revision}>
                    {fmtDate(f.effective)} ·{" "}
                    {PERSONNEL_CATEGORIES.find((c) => c.value === f.category)
                      ?.label || "Не вказано"}{" "}
                    · {f.basis} · {f.author}
                  </p>
                ))}
              </details>
            )}
            {editingPerson && (
              <RespondentForm
                user={person}
                currentUser={currentUser}
                onClose={() => setEditingPerson(false)}
                onSaved={() => {
                  setEditingPerson(false);
                  setRefresh((r) => r + 1);
                }}
              />
            )}
            <AssignmentBlock
              respondentId={respondentId}
              currentUser={currentUser}
              workTabScope={workScope + "-tabs"}
              returnLabel="Робота з людиною"
            />
          </div>
        ) : (
          <>
            {section === "history" && (
              <div className="person-filters">
                <GuideSlot ambient goals="people" enabled={!guidance?.run} number={null}
                  target="history.kind" action="Оберіть тип запису або період і відкрийте потрібний запис в історії." />
                <label>
                  Тип запису
                  <select
                    data-guide="history.kind"
                    className="select"
                    value={filters.kind || ""}
                    onChange={(e) => filter("kind", e.target.value)}
                  >
                    <option value="">Усі типи</option>
                    {Object.entries(kinds).map(([k, t]) => (
                      <option key={k} value={k}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Напрям
                  <select
                    className="select"
                    value={filters.direction || ""}
                    onChange={(e) => filter("direction", e.target.value)}
                  >
                    <option value="">Усі напрями</option>
                    {Object.entries(directions).map(([k, t]) => (
                      <option key={k} value={k}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Від
                  <DateField aria-label="Від"
                    value={filters.from || ""}
                    onChange={(v) => filter("from", v)}
                  />
                </label>
                <label>
                  До
                  <DateField aria-label="До"
                    value={filters.to || ""}
                    onChange={(v) => filter("to", v)}
                  />
                </label>
              </div>
            )}
            <StableResults label={section === "history" ? "Записи історії" : "Записи роботи"} holdScroll={section === "history"} className="person-results"
              scope={respondentId + ":" + section} keepRows={section === "history" && page?.section === section && page.items.length && !error} pending={!data && !error}>
            {error && (
              <div className="ef-error" role="alert">
                {error}{" "}
                <button
                  data-results-nav className="text-btn"
                  onClick={() => setRefresh((n) => n + 1)}
                >
                  Спробувати ще раз
                </button>
              </div>
            )}
            {!data && !error && (
              <FilterLoading empty={section === "history" && page?.section === section &&
                page.respondentId === respondentId && page.items?.length === 0 && <p>За обраними умовами записів немає.</p>}>
                Завантаження…
              </FilterLoading>
            )}
            {section === "work" && data && (
              <>
                {person?.is_active && !person.is_archived && (
                  <div className="person-work-actions" id={workScope}>
                    <div className="care-actions">
                      {full && <GuideTrigger topic="visit" capabilities={{ startVisit: data.can_start_visit }} />}
                      <GuideSlot ambient goals="visit plan" number={3} person={respondentId} enabled={!adding}
                        record="person" recordId={respondentId} bindRecord targetScope={workScope}
                        target={data.can_start_visit ? "visit.new" : !data.can_view_care ? "person.access" : undefined}
                        detailsTopic={!data.can_view_care ? "people" : undefined}
                        step={!data.can_view_care ? "people.access" : undefined}
                        action={data.can_start_visit ? "Відкрийте прийом на потрібний час або натисніть «Новий прийом»."
                          : data.can_view_care ? "Відкрийте наявний прийом у картці." : undefined} />
                      <GuideSlot goals="adapt" person={respondentId} enabled={!data.can_view_care}
                        record="person" recordId={respondentId} bindRecord targetScope={workScope} target="person.access"
                        step="people.access" detailsTopic="people" />
                      <GuideSlot goals="test" person={respondentId} enabled={!data.can_assign_questionnaires && !data.can_view_care}
                        record="person" recordId={respondentId} bindRecord targetScope={workScope} target="person.access"
                        action="Відкрийте «Переглянути закріплення» і звірте чинний строк." detailsTopic="people" />
                      {data.can_start_visit && !adding && (
                        <button data-guide="visit.new" className="btn primary" onClick={() => setAdding(true)}>Новий прийом</button>
                      )}
                      <GuideSlot ambient goals="test" person={respondentId} enabled={data.can_assign_questionnaires}
                        target="person.test" action="Натисніть «Призначити тестування» для цієї людини." />
                      {data.can_assign_questionnaires && (
                        <button data-guide="person.test" className={data.can_start_visit ? "btn" : "btn primary"} onClick={() => go(`/questionnaires?respondent=${respondentId}&new=1`)}>Призначити тестування</button>
                      )}
                      {onPlanEvent && <button className="btn" onClick={() => onPlanEvent(person)}>Запланувати захід</button>}
                    </div>
                    {!data.can_view_care && (
                      <p className="hint">
                        {data.can_assign_questionnaires
                          ? "Для нового прийому потрібне закріплення за напрямом ПсС."
                          : "Для тестування потрібне чинне закріплення, для прийому — закріплення за напрямом ПсС."}
                        {" "}Його оформлює уповноважений керівник. Якщо чинних закріплень ще немає, зверніться до керівника Центру.{" "}
                        <button data-guide="person.access" className="text-btn" onClick={() => select("access")}>Переглянути закріплення</button>
                      </p>
                    )}
                    {data.can_view_care && !data.can_start_visit && <p className="hint">Створення нових прийомів вимкнено в налаштуваннях системи.</p>}
                  </div>
                )}
                {adding && (
                  <AppointmentForm respondentId={respondentId} onCancel={() => setAdding(false)} onOpen={(id) => go("/care/visits/" + id)} />
                )}
                {Object.entries(directions).map(([k, label]) => {
                  const rows = data.items.filter(
                    (r) => group(r.direction) === k,
                  );
                  return rows.length ? (
                    <section key={k}>
                      <h2>{label}</h2>
                      {records(rows)}
                    </section>
                  ) : null;
                })}
                {!data.items.length && <p>Відкритої роботи немає.</p>}
              </>
            )}
            {section === "history" &&
              data &&
              (data.items.length ? (
                records(data.items)
              ) : (
                <p>За обраними умовами записів немає.</p>
              ))}
            {data?.next && moreError?.key === requestKey && <p className="ef-error" role="alert">{moreError.message}</p>}
            {data?.next && (
              <button
                ref={moreButton}
                className="btn ghost small"
                aria-disabled={loadingMore || undefined}
                onClick={more}
              >
                Показати ще
              </button>
            )}
            </StableResults>
          </>
        )}
        {accessData && (
          <div>
          <GuideSlot goals="adapt" person={respondentId} enabled={!!data?.can_view_care} target="person.other"
            action="Розкрийте «Документи та інші дії» й виберіть «Адаптація»." />
          <details className="person-other">
            <summary data-guide="person.other">Документи та інші дії</summary>
            <div>
              {Object.entries(tools)
                .filter(
                  ([k]) =>
                    !["adaptation", "care"].includes(k) || accessData.can_view_care,
                )
                .map(([k, t]) => (
                  <button
                    className="text-btn" disabled={!data}
                    key={k}
                    onClick={() => openLegacy(k)}
                  >
                    {t}
                  </button>
                ))}
            </div>
          </details>
          </div>
        )}
      </section>
    </>
  );
}
