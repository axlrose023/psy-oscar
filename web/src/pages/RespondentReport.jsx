import TestResultStatus from "../components/TestResultStatus.jsx";
import { reviewLabels, specialistStatus, validityLabels } from "../lib/test-labels.js";
import FilterLoading from "../components/FilterLoading.jsx";
import StableResults from "../components/StableResults.jsx";
import { GuideSlot } from "../help/Guidance.jsx";
import { countedNoun, editionLabel } from "../lib/test-labels.js";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { users, testing, questionnaires, reporting } from "../api/index.js";
import { safeReturn } from "../lib/clinical-workflow.jsx";
import { ACTIVITY_TYPES } from "../data.js";
import { personLabel, fmtDate } from "../lib/people.js";
import { accessUnchanged } from "../lib/request-errors.js";
import {
  reportSourceLabel,
  reportWarnings,
} from "../lib/report-presentation.js";
import {
  loadRespondentResults,
  reportRecords,
} from "../lib/respondent-report.js";
import useListView, { useReadKey } from "../hooks/useListView.js";
import useReportSource from "../hooks/useReportSource.js";
import DateField from "../components/DateField.jsx";
import Icon from "../components/Icon.jsx";

const number = (value) =>
  value === null || value === undefined
    ? "—"
    : typeof value === "number"
      ? new Intl.NumberFormat("uk-UA", { maximumSignificantDigits: 10 }).format(
          value,
        )
      : String(value);
const dateTime = (value) =>
  value
    ? new Date(value).toLocaleString("uk-UA", { timeZone: "Europe/Kyiv" })
    : "—";
function sourceLabel(record, attempt) {
  if (!record.attempt_id)
    return record.scan_type
      ? "Паперовий бланк · готові показники"
      : "Ручне внесення";
  const mode = record.source_mode || attempt?.source_mode;
  if (!attempt && !mode) return "";
  return mode === "paper"
    ? "Паперовий бланк · перенесено відповіді"
    : "Електронне тестування";
}

function eventSource(record) {
  if (!record.event_id) return "";
  return [
    record.event_is_visit ? "Прийом" : "Захід",
    record.event_start_time?.slice(0, 5),
    "№ " + record.event_id.slice(-8),
  ].filter(Boolean).join(" ");
}

export function ReportRecord({
  record,
  detail,
  onOpenResult,
  returnTo,
  returnState,
}) {
  const automatic = !!record.attempt_id;
  const mbdo = detail?.report?.kind === "mbdo";
  const warnings = detail ? reportWarnings(detail) : [];
  const exceeded =
    detail?.report?.validity_checks?.filter((c) => c.status === "exceeded") ||
    [];
  return (
    <article className="respondent-report-record">
      <header>
        <div>
          <h2>{record.methodic?.name || detail?.title || "Методика"}</h2>
          <p>
            {fmtDate(record.test_date)} ·{" "}
            {ACTIVITY_TYPES.find((a) => a.value === record.activity_type)
              ?.label || record.activity_type}{" "}
            · {personLabel(record.psychologist)}
            {record.event_id && <> · {eventSource(record)}</>}
          </p>
        </div>
        {automatic ? (
          <Link
            id={"report-source-" + record.id}
            className="text-btn qt-no-print"
            to={`/questionnaires/${record.attempt_id}`}
            state={{ fromReport: true, returnTo, returnState }}
          >
            Відкрити результат <Icon name="chevron" size={14} />
          </Link>
        ) : (
          <button
            id={"report-source-" + record.id}
            className="text-btn qt-no-print"
            onClick={() => onOpenResult?.(record.id, returnState)}
          >
            Відкрити результат <Icon name="chevron" size={14} />
          </button>
        )}
      </header>
      {automatic ? (
        <>
          <p className="report-record-meta">
            {sourceLabel(record, detail)} ·{" "}
            {detail.norm_group_label || "Без нормативного перетворення"} ·
            Редакція {editionLabel(detail.version)} · Відповідей {detail.answered} /{" "}
            {detail.total}
          </p>
          <p className="report-validity">
            {validityLabels[detail.calculation?.validity] ||
              validityLabels.not_evaluated}
          </p>
          {exceeded.length > 0 && (
            <p className="report-validity-alert">
              За правилами джерела перевищено пороги достовірності:{" "}
              {exceeded.map((s) => s.id).join(", ")}. Деталі — в результаті
              методики.
            </p>
          )}
          {warnings.length > 0 && (
            <ul className="report-limitations">
              {warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          <div className="report-scale-details">
            <div className="qt-table-wrap">
              <table className="tbl">
                <caption className="sr-only">
                  Шкали: {record.methodic?.name}
                </caption>
                <thead>
                  <tr>
                    <th>Шкала</th>
                    <th>Сирий бал</th>
                    {mbdo && (
                      <>
                        <th>Поправка K</th>
                        <th>Скориг. бал</th>
                        <th>T-бал</th>
                      </>
                    )}
                    <th>Пояснення</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.report.scales.map((s) => (
                    <tr key={s.id}>
                      <th scope="row">{s.label}</th>
                      <td>
                        {number(s.raw)}
                        {s.alternatives && (
                          <small className="sub">
                            ММ: {number(s.alternatives["5_variant_1"])}; Mf:{" "}
                            {number(s.alternatives["5_variant_2"])}
                          </small>
                        )}
                      </td>
                      {mbdo && (
                        <>
                          <td>
                            {s.correction_rule
                              ? number(s.correction)
                              : "Не вводиться"}
                          </td>
                          <td>{number(s.corrected)}</td>
                          <td>{number(s.t)}</td>
                        </>
                      )}
                      <td>
                        {[s.issue, s.correction_rule]
                          .filter(Boolean)
                          .join(". ") || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {detail.calculation?.conclusions?.length > 0 && (
            <div className="report-automatic-conclusions">
              <h3>За правилами методики</h3>
              {detail.calculation.conclusions.map((c) => (
                <p key={c.id}>
                  <strong>{c.title}.</strong> {c.text}
                </p>
              ))}
            </div>
          )}
          {detail.observations && (
            <p className="preserve-lines">
              <strong>Спостереження:</strong> {detail.observations}
            </p>
          )}
          <div className="report-clinician-conclusion">
            <h3>Висновок психолога</h3>
            <small>{reviewLabels[specialistStatus(detail)]}</small>
            <p className="preserve-lines">
              {detail.conclusion || "Висновок ще не внесено"}
            </p>
            {specialistStatus(detail) === "conclusion_recorded" && (
              <small>
                Збережено {dateTime(detail.reviewed_at)} ·{" "}
                {detail.reviewed_by_name}
              </small>
            )}
          </div>
          {detail.source && (
            <p className="report-record-source">
              Джерело: {reportSourceLabel(detail.source)}
            </p>
          )}
        </>
      ) : (
        <>
          <p className="report-record-meta">{sourceLabel(record)}</p>
          <TestResultStatus result={record} />
          <div className="report-scale-details">
            <div className="qt-table-wrap">
              <table className="tbl">
                <caption className="sr-only">
                  Шкали: {record.methodic?.name}
                </caption>
                <thead>
                  <tr>
                    <th>Шкала / показник</th>
                    <th>Збережене значення</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(record.scale_results || {}).map(
                    ([key, value]) => (
                      <tr key={key}>
                        <th scope="row">{key}</th>
                        <td>{number(value)}</td>
                      </tr>
                    ),
                  )}
                </tbody>
              </table>
              {!Object.keys(record.scale_results || {}).length && (
                <p className="hint">Показники не внесені.</p>
              )}
            </div>
          </div>
          {record.notes && (
            <p className="preserve-lines">
              <strong>Примітки психолога:</strong> {record.notes}
            </p>
          )}
        </>
      )}
    </article>
  );
}
async function loadAttempts(rows, personId, active, onProgress) {
  const electronic = rows.filter((r) => r.attempt_id);
  const items = {};
  for (let i = 0; i < electronic.length; i += 4) {
    if (!active()) return items;
    const batch = await Promise.all(
      electronic.slice(i, i + 4).map(async (r) => {
        const result = await questionnaires.detail(r.attempt_id);
        if (
          result.respondent_id !== personId ||
          result.status !== "scored" ||
          !result.report?.scales
        )
          throw new Error("Один із результатів недоступний. Оновіть звіт.");
        return [r.attempt_id, result];
      }),
    );
    Object.assign(items, Object.fromEntries(batch));
    if (active()) onProgress?.(Math.min(i + 4, electronic.length));
  }
  return items;
}

export default function RespondentReportPage({
  onOpenResult,
  onAccessDenied,
  sourceRevision = 0,
}) {
  const { id } = useParams();
  return (
    <ReportForPerson
      key={id}
      id={id}
      onOpenResult={onOpenResult}
      onAccessDenied={onAccessDenied}
      sourceRevision={sourceRevision}
    />
  );
}
const EMPTY_PRINT_VIEW = {};

function ReportForPerson({ id, onOpenResult, onAccessDenied, sourceRevision }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [view, setView] = useListView("report", {
    from: "",
    to: "",
    activity: "",
    page: 1,
  });
  const [records, setRecords] = useState(null),
    [knownPerson, setPerson] = useState(null),
    [knownSummary, setSummary] = useState(null),
    [details, setDetails] = useState(null),
    [failure, setFailure] = useState(null),
    [detailError, setDetailError] = useState(""),
    [retry, setRetry] = useState(0),
    [progress, setProgress] = useState(0),
    [generatedAt, setGeneratedAt] = useState(null),
    [printError, setPrintError] = useState(""),
    [checkingPrint, setCheckingPrint] = useState(false);
  const printView =
    location.state?.reportPrint?.person === id
      ? location.state.reportPrint
      : EMPTY_PRINT_VIEW;
  const choosing = !!printView.choosing;
  const picked = printView.picked || [];
  const pendingPrintView = useRef(printView);
  useLayoutEffect(() => {
    pendingPrintView.current = printView;
  }, [location.key, printView]);
  const showScales = !!printView.showScales;
  const pageSize = 12;
  const query = JSON.stringify(choosing ? { choosing: true } : {
    page: view.page, page_size: pageSize, test_date__gte: view.from,
    test_date__lte: view.to, activity_type: view.activity,
  });
  const invalidPeriod = !!view.from && !!view.to && view.from > view.to;
  const requestKey = useReadKey(query, JSON.stringify([retry, sourceRevision, invalidPeriod]));
  const error = failure?.key === requestKey ? failure.message : "";
  const fail = useCallback((e) => {
    if (!accessUnchanged(e)) {
      setSummary(null);
      setPerson(null);
      setGeneratedAt(null);
      onAccessDenied?.();
    }
    setRecords(null);
    setDetails(null);
    setDetailError("");
    setFailure({ key: requestKey, message: e.message });
  }, [requestKey, onAccessDenied]);
  useEffect(() => {
    if (invalidPeriod) return;
    let active = true;
    const params = JSON.parse(query);
    const requests = [
      users.get(id),
      params.choosing
        ? loadRespondentResults(
          (params) => testing.listResults({ ...params, for_report: true }), id, () => active,
        ).then((items) => ({ items, total: items.length }))
        : testing.listResults({ ...params, respondent_id: id, for_report: true })
            .then((result) => {
              const { items, total } = result;
              const remaining = Math.max(0, total - (params.page - 1) * pageSize);
              if (!Number.isInteger(total) || total < 0 || !Array.isArray(items) ||
                  items.length !== Math.min(pageSize, remaining) ||
                  items.some((item) => !item.id || item.respondent?.id !== id) ||
                  new Set(items.map((item) => item.id)).size !== items.length) {
                throw new Error("Не вдалося перевірити сторінку результатів. Оновіть звіт.");
              }
              return result;
            }),
      reporting.personOptions(id),
    ];
    // Promise.all reports only the first failure. A refusal that arrives after
    // a server failure must still clear the person.
    for (const request of requests) request.catch((e) => { if (active && !accessUnchanged(e)) fail(e); });
    Promise.all(requests)
      .then(([p, results, access]) => {
        if (active) {
          setSummary({ id, allowed: access.can_view_summary });
          setPerson(p);
          setDetails(null);
          setRecords({ ...results, requestKey, choosing });
          setFailure(null);
        }
      })
      .catch((e) => { if (active && accessUnchanged(e)) fail(e); });
    return () => {
      active = false;
    };
  }, [id, query, requestKey, invalidPeriod, choosing, fail]);
  const person = knownPerson?.id === id ? knownPerson : null;
  const summary = knownSummary?.id === id && knownSummary.allowed;
  const loaded = records?.requestKey === requestKey ? records : null;
  const available = reportRecords(loaded?.items || [], view);
  const count = choosing ? available.length : loaded?.total || 0;
  const pages = Math.ceil(count / pageSize);
  const page = Math.max(1, Math.min(view.page, pages));
  const choiceRows = available.slice((page - 1) * pageSize, page * pageSize);
  const pickedIds = new Set(picked);
  const selected = choosing
    ? available.filter((r) => pickedIds.has(r.id))
    : available;
  const selectionKey = useReadKey(JSON.stringify(selected.map((r) => r.id)), requestKey);
  useEffect(() => {
    if (loaded && !choosing && view.page > Math.max(1, pages)) setView({ page });
  }, [loaded, choosing, view.page, pages, page, setView]);
  const selectionHeading = useRef(null);
  const focusPicker = useRef(false);
  useEffect(() => {
    if (choosing && focusPicker.current && selectionHeading.current) {
      selectionHeading.current.focus();
      focusPicker.current = false;
    }
  }, [choosing, records]);
  const printGeneration = useRef(0);
  const printPage = useRef(null);
  const printAction = useRef(null);
  useEffect(() => {
    const page = printPage.current;
    const finish = () => {
      page.dataset.printable = "false";
    };
    const shortcut = (event) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "p" &&
        !document.querySelector('[aria-modal="true"]')
      ) {
        event.preventDefault();
        printAction.current?.click();
      }
    };
    window.addEventListener("afterprint", finish);
    window.addEventListener("keydown", shortcut);
    return () => {
      window.removeEventListener("afterprint", finish);
      window.removeEventListener("keydown", shortcut);
    };
  }, []);

  function printState(changes) {
    const current = pendingPrintView.current;
    return {
      ...location.state,
      reportPrint: { ...current, person: id, ...changes(current) },
    };
  }
  function updatePrintView(changes) {
    setPrintError("");
    const state = printState(changes);
    pendingPrintView.current = state.reportPrint;
    printGeneration.current += 1;
    if (printPage.current) printPage.current.dataset.printable = "false";
    navigate(location.pathname + location.search, {
      replace: true,
      preventScrollReset: true,
      state,
    });
  }
  function changeFilters(change) {
    setPrintError("");
    change = { ...change, page: 1 };
    const next = { ...view, ...change };
    if (!choosing || !loaded || (next.from && next.to && next.from > next.to)) {
      setView(change);
      return;
    }
    const visible = new Set(reportRecords(loaded.items, next).map((r) => r.id));
    setView(
      change,
      printState((current) => ({
        picked: (current.picked || []).filter((key) => visible.has(key)),
      })),
    );
  }
  useLayoutEffect(() => {
    const page = printPage.current;
    return () => {
      printGeneration.current += 1;
      if (page) page.dataset.printable = "false";
    };
  }, [
    selectionKey,
    sourceRevision,
    retry,
    choosing,
    view.from,
    view.to,
    view.activity,
  ]);
  useEffect(() => {
    let active = true;
    if (loaded && !error && !invalidPeriod) {
      const chosen = new Set(JSON.parse(selectionKey.params));
      loadAttempts(
        loaded.items.filter((r) => chosen.has(r.id)),
        id,
        () => active,
        setProgress,
      ).then(
        (items) => {
          if (!active) return;
          setDetails((old) => ({
            key: selectionKey,
            items: { ...old?.items, ...items },
          }));
          setDetailError("");
          setGeneratedAt(new Date().toISOString());
        },
        (err) => {
          if (!active) return;
          if (!accessUnchanged(err)) fail(err);
          else setDetailError(err.message);
        },
      );
    }
    return () => {
      active = false;
    };
  }, [loaded, selectionKey, id, error, invalidPeriod, fail]);
  const ready =
    loaded &&
    details?.key === selectionKey &&
    !error &&
    !detailError &&
    !invalidPeriod;
  const returnToSource = useReportSource(!!ready);
  function refresh() {
    setFailure(null);
    setDetailError("");
    setProgress(0);
    setRetry((n) => n + 1);
  }
  async function print() {
    if (!choosing || !ready || !selected.length || checkingPrint) return;
    const generation = printGeneration.current;
    const active = () => printGeneration.current === generation;
    setPrintError("");
    setCheckingPrint(true);
    try {
      const fresh = await loadRespondentResults(
        (params) => testing.listResults({ ...params, for_report: true }),
        id,
        active,
      );
      if (!active()) return;
      const ids = new Set(selected.map((r) => r.id));
      const rows = fresh.filter((r) => ids.has(r.id));
      const items = await loadAttempts(rows, id, active);
      if (!active()) return;
      if (
        JSON.stringify(rows) !== JSON.stringify(selected) ||
        Object.keys(items).some(
          (key) =>
            JSON.stringify(items[key]) !== JSON.stringify(details.items[key]),
        )
      ) {
        setPrintError(
          "Дані змінилися. Перевірте оновлений склад звіту перед друком.",
        );
        refresh();
        return;
      }
    } catch (err) {
      if (active()) {
        if (!accessUnchanged(err)) fail(err);
        else {
          setPrintError(err.message);
          refresh();
        }
      }
      return;
    } finally {
      setCheckingPrint(false);
    }
    try {
      printPage.current.dataset.printable = "true";
      window.print();
    } catch {
      if (printPage.current) printPage.current.dataset.printable = "false";
      setPrintError("Не вдалося відкрити друк. Спробуйте ще раз.");
    }
  }
  function chooseForPrint() {
    focusPicker.current = true;
    setView({ page: 1 }, printState(() => ({ choosing: true })));
  }
  return (
    <div
      className={`page respondent-report ${showScales || choosing ? "with-scales" : ""}`}
      ref={printPage}
      data-printable="false"
    >
      <GuideSlot ambient goals="person-report" number={5} person={id} enabled={!!person}
        action={printError ? "Перевірте повідомлення, перш ніж повторити підготовку до друку."
          : choosing ? "Позначте потрібні проходження, потім натисніть «Друк / PDF»."
          : !loaded || available.length ? "Звірте період та результати й натисніть «Підготувати до друку»." : "За цим відбором немає проходжень для друку. Перевірте період або поверніться до досьє."}
        target={choosing && !selected.length ? "report.pick" : "report.print"} />
      <div className="respondent-report-toolbar qt-no-print">
        <Link
          className="btn ghost"
          to={safeReturn(location.state?.returnTo, `/respondents/${id}`)}
          state={location.state?.returnState}
        >
          <Icon name="arrow" size={15} />
          До досьє
        </Link>
        {summary && (
          <Link
            className="btn ghost"
            to={`/respondents/${id}/report/summary`}
            state={{
              returnTo: location.pathname + location.search,
              returnState: location.state,
            }}
          >
            Зведений звіт респондента
          </Link>
        )}
        {choosing && (
          <button
            className="btn ghost"
            onClick={() => setView({ page: 1 }, printState(() => ({ choosing: false })))}
          >
            До перегляду
          </button>
        )}
        <button
          className="btn primary"
          disabled={
            choosing
              ? !ready || !selected.length || checkingPrint
              : !available.length || invalidPeriod || !!detailError || (!!generatedAt && !ready)
          }
          data-guide="report.print" ref={printAction}
          onClick={choosing ? print : chooseForPrint}
        >
          <Icon name="print" size={16} />
          {choosing
            ? checkingPrint
              ? "Перевіряємо…"
              : "Друк / PDF"
            : "Підготувати до друку"}
        </button>
      </div>
      <header className="respondent-report-heading">
        <h1 id="report-rows-heading" tabIndex={-1}>Звіт за тестуванням</h1>
        <p id="report-source-notice" role="status" />
        {person && <h2>{personLabel(person)}</h2>}
        {generatedAt && (
          <p className="report-print-meta">
            Сформовано {dateTime(generatedAt)}. Результати в межах доступу
            психолога.
          </p>
        )}
        <p>
          {view.from ? fmtDate(view.from) : "Від першого запису"} —{" "}
          {view.to ? fmtDate(view.to) : "до останнього запису"}
          {view.activity
            ? ` · ${ACTIVITY_TYPES.find((a) => a.value === view.activity)?.label || view.activity}`
            : " · усі напрями"}
        </p>
      </header>
      <div className="filterbar respondent-report-filters qt-no-print">
        <div className="field">
          <label className="field-label" htmlFor="test-report-from">
            Від
          </label>
          <DateField
            id="test-report-from"
            value={view.from}
            onChange={(from) => changeFilters({ from })}
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="test-report-to">
            До
          </label>
          <DateField
            id="test-report-to"
            value={view.to}
            onChange={(to) => changeFilters({ to })}
          />
        </div>
        <label className="field">
          <span className="field-label">Напрям роботи</span>
          <select
            className="select"
            value={view.activity}
            onChange={(e) => changeFilters({ activity: e.target.value })}
          >
            <option value="">Усі напрями</option>
            {ACTIVITY_TYPES.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        {!choosing && (
          <label className="report-show-scales">
            <input
              type="checkbox"
              checked={showScales}
              onChange={(e) =>
                updatePrintView(() => ({ showScales: e.target.checked }))
              }
            />
            Показати шкали
          </label>
        )}
        <button className="btn ghost small" onClick={refresh}>
          Оновити
        </button>
      </div>
      <p className="report-print-instruction">
        Щоб надрукувати звіт, оберіть результати у формі «Підготувати до друку».
      </p>
      <StableResults label="Результати звіту" className={generatedAt ? "report-results" : ""}
        keepRows={!choosing && !records?.choosing && !invalidPeriod && !detailError && records?.items.length}
        pending={!ready && !error && !detailError && !invalidPeriod}>
      {loaded && pages > 1 && !invalidPeriod && (
        <nav className="catalog-actions qt-no-print" aria-label="Сторінки результатів">
          <button data-results-nav className="btn ghost small" disabled={page === 1} onClick={() => setView({ page: page - 1 })}>Новіші</button>
          <span>{page} / {pages} · {count} {countedNoun(count, "результат", "результати", "результатів")}</span>
          <button data-results-nav className="btn ghost small" disabled={page >= pages} onClick={() => setView({ page: page + 1 })}>Попередні результати</button>
        </nav>
      )}
      {choosing && loaded && !invalidPeriod && (
        <section
          className="qt-no-print report-pick"
          aria-labelledby="report-pick-heading"
        >
          <div className="workspace-section-head">
            <h2 id="report-pick-heading" ref={selectionHeading} tabIndex={-1}>
              Результати для друку · {selected.length} із {available.length}
            </h2>
            {available.length > 1 && (
              <button
                className="btn ghost small"
                onClick={() =>
                  updatePrintView((current) => ({
                    picked:
                      available.every((r) => current.picked?.includes(r.id))
                        ? []
                        : available.map((r) => r.id),
                  }))
                }
              >
                {selected.length === available.length
                  ? "Зняти всі"
                  : "Вибрати всі"}
              </button>
            )}
          </div>
          <div className="report-choice-list">
            {choiceRows.map((r, index) => {
              const attempt = details?.items[r.attempt_id];
              const source = sourceLabel(r, attempt);
              const edition = r.questionnaire_version || attempt?.version;
              const direction = ACTIVITY_TYPES.find(
                (a) => a.value === r.activity_type,
              )?.label;
              return (
                <label className="report-print-choice" key={r.id}>
                  <input
                    type="checkbox"
                    data-guide={index === 0 ? "report.pick" : undefined}
                    checked={pickedIds.has(r.id)}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      updatePrintView((current) => {
                        const ids = new Set(current.picked);
                        if (checked) ids.add(r.id);
                        else ids.delete(r.id);
                        return { picked: [...ids] };
                      });
                    }}
                  />
                  <span>
                    {r.methodic?.name || "Методика"}
                    <small className="sub">
                      {[
                        fmtDate(r.test_date),
                        direction,
                        source,
                        eventSource(r),
                        r.created_at && "Внесено " + dateTime(r.created_at),
                        edition && "Редакція " + edition,
                        "Запис " + ((page - 1) * pageSize + index + 1),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </span>
                </label>
              );
            })}
          </div>
        </section>
      )}
      {invalidPeriod && (
        <p role="alert" className="ef-error">
          Початок періоду має передувати завершенню.
        </p>
      )}
      {(error || detailError) && (
        <p role="alert" className="ef-error">
          {error || detailError}{" "}
          <button data-results-nav className="text-btn" onClick={refresh}>
            Повторити
          </button>
        </p>
      )}
      {printError && (
        <p role="alert" className="ef-error">
          {printError}
        </p>
      )}
      {!ready && !error && !detailError && !invalidPeriod && (
        <FilterLoading>
          Готуємо результати…{" "}
          {progress > 0 && `Перевірено ${progress} електронних проходжень.`}
        </FilterLoading>
      )}
      {ready && (
        <>
          {selected.length > 0 && (
            <p className="report-scope-note">
              {choosing ? `Результатів у звіті — ${selected.length}. Методик — ${new Set(selected.map((r) => r.methodic?.id)).size}.` : `Результатів за обраними умовами — ${count}.`} Наведено
              окремі збережені результати за обраний період. Загальний висновок
              ППВ оформлюється психологом у довідці.
            </p>
          )}
          {!selected.length && (
            <p role="status" className="workspace-empty">
              {available.length
                ? "Оберіть результати, які потрібно включити до звіту."
                : "За обраний період результатів немає."}
            </p>
          )}
          {selected.map((r) => (
            <ReportRecord
              key={r.id}
              record={r}
              detail={details.items[r.attempt_id]}
              onOpenResult={onOpenResult}
              returnTo={location.pathname + location.search}
              returnState={returnToSource(r.id)}
            />
          ))}
          <footer className="respondent-report-footer qt-no-print">
            Сформовано {dateTime(generatedAt)}. Показано результати, доступні
            вашому обліковому запису. Під час друку включаються всі збережені
            шкали та зауваження.
          </footer>
        </>
      )}
      </StableResults>
    </div>
  );
}
