import { readErrorMessage } from "../lib/request-errors.js";
import FilterLoading from "../components/FilterLoading.jsx";
import StableResults from "../components/StableResults.jsx";
import { goals } from "../help/guidance.js";
import { useGuidance } from "../help/guidance-context.js";
import { useGuidanceAction } from "../help/guidance-context.js";
import { GuideSlot } from "../help/Guidance.jsx";
import { GuideTrigger } from "../help/Guide.jsx";
import {
  attemptActionLabel, attemptWorkPath, editionLabel, isActiveAttempt,
  reviewLabels, specialistStatus,
} from "../lib/test-labels.js";
import { fmtDate } from "../lib/people.js";
import { useUiFeatures } from "../lib/ui-features.js";
import useListView, { useLastAvailablePage, useReadKey } from "../hooks/useListView.js";
import AttemptDataTable from "../components/AttemptDataTable.jsx";
import FilePicker from "../components/FilePicker.jsx";
import { recordActivation } from "../lib/record-activation.js";
import { reportSourceLabel } from "../lib/report-presentation.js";
import { manualDefinition } from "../lib/questionnaire-authoring.js";
import { screeningReturn } from "../lib/planning-calendar.js";
import UnsavedNavigationGuard from "../components/UnsavedNavigationGuard.jsx";
import { useEffect, useLayoutEffect, useState, useRef, useCallback } from "react";
import {
  useNavigate,
  useParams,
  useSearchParams,
  useLocation,
} from "react-router-dom";
import {
  useClinicalWorkflow,
  markRecent,
  safeReturn,
} from "../lib/clinical-workflow.jsx";
import MethodicLibrary from "../components/MethodicLibrary.jsx";
import ResultOverview from "../components/ResultOverview.jsx";
import {
  questionnaires as api,
  events,
  testing,
  supervised,
  handoffOrigin,
  workflow,
  users,
} from "../api/index.js";
import RespondentPicker from "../components/RespondentPicker.jsx";
import ConfirmDialog from "../components/ConfirmDialog.jsx";
import QuestionnaireReport from "../components/QuestionnaireReport.jsx";
import QuestionnaireEditor from "../components/QuestionnaireEditor.jsx";
import Icon from "../components/Icon.jsx";
import AdaptiveDrawer from "../components/AdaptiveDrawer.jsx";
import { ACTIVITY_TYPES } from "../data.js";
import "../questionnaires.css";

const statuses = {
  assigned: "Призначено",
  in_progress: "Проходиться",
  scored: "Завершено",
  cancelled: "Скасовано",
};
const versionStatuses = {
  draft: "Чернетка",
  published: "Активна",
  retired: "Архівна",
};
const date = (s) =>
  s ? new Date(s).toLocaleString("uk-UA", { timeZone: "Europe/Kyiv" }) : "—";
const Status = ({ value }) => (
  <span className={`qt-status qt-status-${value}`}>
    {statuses[value] || versionStatuses[value] || value}
  </span>
);

export function AttemptList({ respondentId, refresh = 0, onOpen }) {
  const guidance = useGuidance();
  const navigate = useNavigate();
  const { pathname, search: queryString, state } = useLocation();
  const { enabled: workspaceEnabled } = useClinicalWorkflow();
  const { features } = useUiFeatures();
  const [view, setView, { type, typing, applied }] = useListView(
    respondentId ? "person_attempt" : "attempt",
    { q: "", status: "", page: 1 },
  );
  const { q: search } = view;
  const { q: query, status, page } = applied;
  const setPage = (next) =>
    setView({ page: typeof next === "function" ? next(page) : next });
  const [response, setResponse] = useState(null),
    [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const queryKey = useReadKey(JSON.stringify([page, query, status, respondentId, refresh, retry]));
  const loading = typing || response?.key !== queryKey;
  const data = loading ? null : response.data;
  useLastAvailablePage(page, data?.total, 10, setView);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      api
        .list({
          respondent_id: respondentId,
          page,
          page_size: 10,
          status: status || undefined,
          search: query || undefined,
        })
        .then((r) => {
          if (active) {
            setResponse({ key: queryKey, data: r });
            setError("");
          }
        })
        .catch((e) => {
          if (active) {
            setResponse({ key: queryKey, data: null });
            setError(readErrorMessage(e));
          }
        });
    }, 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [respondentId, refresh, page, status, query, retry, queryKey]);
  function open(a) {
    onOpen?.();
    navigate(attemptWorkPath(a), {
      state: {
        returnTo: pathname + queryString,
        returnState: state,
      },
    });
  }
  const emptyNotice = (
    <div className="qt-empty">
      <Icon name="survey" size={32} />
      <h2>Тестувань не знайдено</h2>
      <p>Перевірте пошук і статус або призначте нове тестування.</p>
    </div>
  );
  return (
    <div className="qt-list">
      <GuideSlot goals="test" number={2} enabled={guidance?.run?.goal.reviewExisting === true}
        target={status !== "scored" ? "attempt.status" : "attempt.search"}
        action={status !== "scored" ? "У полі «Статус» виберіть «Завершено»."
          : data?.total === 0 ? "За цим пошуком завершених тестів немає. Перевірте ім’я або назву методики."
            : "Знайдіть людину або методику в полі «Пошук» і відкрийте потрібний результат."} />
      <div
        className={
          features.tables ? "qt-toolbar ready-filterbar" : "qt-toolbar"
        }
      >
        <label className="field">
          <span className="field-label">Пошук</span>
          <input
            className="input"
            data-guide="attempt.search"
            placeholder="Респондент або методика"
            maxLength={200}
            value={search}
            onChange={(e) => type({ q: e.target.value, page: 1 })}
          />
        </label>
        <label className="field">
          <span className="field-label">Статус</span>
          <select
            className="select"
            data-guide="attempt.status"
            value={view.status}
            onChange={(e) => {
              setView({ status: e.target.value, page: 1 });
            }}
          >
            <option value="">Усі статуси</option>
            {Object.entries(statuses).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <button
          className="btn ghost"
          disabled={!view.status && !search}
          onClick={() => {
            setView({ status: "", q: "", page: 1 });
          }}
        >
          Скинути фільтри
        </button>
      </div>
      <StableResults label="Список тестувань" holdScroll pending={loading}
        scope={respondentId} typing={typing} previewItems={!error && response?.data?.items}>
      {!loading && error && (
        <p role="alert" className="ef-error">
          {error}{" "}
          <button data-results-nav className="text-btn" onClick={() => setRetry((x) => x + 1)}>
            Повторити
          </button>
        </p>
      )}
      {loading ? (
        <FilterLoading typing={typing}>
          Завантаження тестувань…
        </FilterLoading>
      ) : !error && !data?.items.length && emptyNotice}
      {data?.items.length > 0 &&
        (features.tables ? (
          <AttemptDataTable
            data={data.items}
            respondentId={respondentId}
            loading={loading}
            onOpen={open}
            onPerson={(id) => {
              onOpen?.();
              navigate(
                workspaceEnabled
                  ? `/respondents/${id}`
                  : `/respondents?dossier=${id}`,
                {
                  state: {
                    returnTo: window.location.pathname + window.location.search,
                  },
                },
              );
            }}
          />
        ) : (
          <div className="qt-table-wrap" aria-busy={loading}>
            <table className="tbl qt-attempt-table">
              <thead>
                <tr>
                  <th scope="col">Дата призначення</th>
                  {!respondentId && <th scope="col">Респондент</th>}
                  <th scope="col">Методика</th>
                  <th scope="col">Статус</th>
                  <th scope="col">Відповіді</th>
                  <th scope="col">Дія</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((a) => (
                  <tr
                    key={a.id}
                    {...recordActivation(
                      a,
                      open,
                      `Відкрити тестування: ${a.title}`,
                    )}
                  >
                    <td>{date(a.created_at)}</td>
                    {!respondentId && (
                      <td>
                        <button
                          className="table-link"
                          onClick={() => {
                            onOpen?.();
                            navigate(
                              workspaceEnabled
                                ? `/respondents/${a.respondent_id}`
                                : `/respondents?dossier=${a.respondent_id}`,
                              {
                                state: {
                                  returnTo:
                                    window.location.pathname +
                                    window.location.search,
                                },
                              },
                            );
                          }}
                        >
                          {a.respondent_name}
                        </button>
                      </td>
                    )}
                    <td className="method-title">
                      <button className="table-link" onClick={() => open(a)}>
                        {a.title}
                      </button>
                      {a.assessment && <div className="hint">У наборі · {a.assessment.name}</div>}
                    </td>
                    <td>
                      <Status value={a.status} />
                    </td>
                    <td>
                      {a.answered} / {a.total}
                    </td>
                    <td>
                      <button
                        className={`btn ${a.status === "scored" ? "ghost" : "primary"} small`}
                        onClick={() => open(a)}
                      >
                        {attemptActionLabel(a)}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      {data && data.total > 0 && (
        <div className="qt-pagination">
          <span>
            {(page - 1) * 10 + 1}–{Math.min(page * 10, data.total)} із{" "}
            {data.total}
          </span>
          <div>
            <button
              data-results-nav className="btn ghost small"
              disabled={page === 1 || loading}
              onClick={() => setPage((p) => p - 1)}
            >
              ← Попередня
            </button>
            <button
              data-results-nav className="btn ghost small"
              disabled={page * 10 >= data.total || loading}
              onClick={() => setPage((p) => p + 1)}
            >
              Наступна →
            </button>
          </div>
        </div>
      )}
      </StableResults>
    </div>
  );
}

export default function QuestionnairesPage({
  currentUser,
  respondentId,
  initialTab,
  autoNew,
}) {
  const guidance = useGuidance();
  const { enabled: workspaceEnabled } = useClinicalWorkflow();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const originState = useLocation().state;
  const origin = safeReturn(originState?.returnTo, null);
  const eventId = searchParams.get("event");
  const [linkedEvent, setLinkedEvent] = useState(null);
  const eventDirection =
    linkedEvent?.id === eventId ? linkedEvent.activity_type : "";
  useEffect(() => {
    if (!eventId) return;
    let active = true;
    events
      .get(eventId)
      .then((event) => {
        if (active) setLinkedEvent(event);
      })
      .catch(() => {
        if (active)
          setLinkedEvent({
            id: eventId,
            error: "Не вдалося завантажити напрям заходу.",
          });
      });
    return () => {
      active = false;
    };
  }, [eventId]);
  function changeTab(value, bundle) {
    if (busy || (tab === value && !bundle)) return;
    const next = new URLSearchParams(searchParams);
    next.set("tab", value);
    next.delete("new");
    if (bundle) {
      if (person) next.set("respondent", person);
      next.set("library_mode", "electronic");
      for (const key of ["library_q", "library_category", "library_view"]) next.delete(key);
    }
    setAssigning(false);
    setSearchParams(next, { replace: true, state: { ...originState, bundle } });
  }

  const [catalog, setCatalog] = useState([]),
    [methodics, setMethodics] = useState([]),
    [person, setPerson] = useState(respondentId || ""),
    [personName, setPersonName] = useState("");
  const [versionId, setVersionId] = useState(""),
    [group, setGroup] = useState(""),
    [direction, setDirection] = useState(originState?.bundle?.direction || "ppv"),
    [previousChoices, setPreviousChoices] = useState({});
  const tab = (searchParams.get("tab") || initialTab) === "catalog" ? "catalog" : "attempts";
  const [tabContext, setTabContext] = useState({ tab, autoNew });
  const [visitedAttempts, setVisitedAttempts] = useState(tab === "attempts");
  const [refresh, setRefresh] = useState(0),
    [loading, setLoading] = useState(true);
  const [error, setError] = useState(""),
    [success, setSuccess] = useState(""),
    [busy, setBusy] = useState(false),
    [confirm, setConfirm] = useState(null);
  const [assigning, setAssigning] = useState(!!autoNew),
    [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [search, setSearch] = useState(""),
    [versionFilter, setVersionFilter] = useState(""),
    [expanded, setExpanded] = useState(null),
    [editor, setEditor] = useState(null);
  const [catalogError, setCatalogError] = useState("");
  const publishedEditions = catalog.filter((version) => version.status === "published" && !version.publication_hold);
  const noEditions = !loading && !catalogError && publishedEditions.length === 0;
  const [manualEnabled, setManualEnabled] = useState(false);
  const [editionNotice, setEditionNotice] = useState(null);
  const [statusError, setStatusError] = useState("");
  const tabEpoch = useRef(0);
  useLayoutEffect(() => { tabEpoch.current += 1; }, [tab]);
  if (tabContext.tab !== tab || tabContext.autoNew !== autoNew) {
    const changedTab = tabContext.tab !== tab;
    setTabContext({ tab, autoNew });
    if (changedTab || autoNew) {
      setAssigning(!!autoNew);
      setVersionId("");
      setGroup("");
      setDirection(originState?.bundle?.direction || "ppv");
      setPreviousChoices({});
      setPerson(respondentId || "");
      setRequestId(crypto.randomUUID());
      setError("");
      setSuccess("");
      setBusy(false);
      setConfirm(null);
      setEditor(null);
      setEditionNotice(null);
      setStatusError("");
      if (changedTab) {
        setSearch("");
        setVersionFilter("");
        setExpanded(null);
      }
    }
  }
  if (tab === "attempts" && !visitedAttempts) setVisitedAttempts(true);
  const isAdmin = currentUser.role === "admin",
    selected = catalog.find((v) => v.id === versionId);
  useEffect(() => {
    if (!isAdmin || tab !== "catalog") return;
    let active = true;
    api.authoringOptions().then(
      (settings) => {
        if (active) setManualEnabled(settings.enabled);
      },
      () => { if (active) setManualEnabled(false); },
    );
    return () => {
      active = false;
    };
  }, [isAdmin, tab]);
  useEffect(() => {
    let active = true;
    Promise.allSettled([api.catalog(), testing.listMethodics()]).then(([editions, methods]) => {
      if (!active) return;
      if (editions.status === "fulfilled") {
        setCatalog(editions.value);
        setCatalogError("");
      } else setCatalogError(editions.reason.message);
      if (methods.status === "fulfilled") setMethodics(methods.value);
      else setError(methods.reason.message);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [refresh]);
  useEffect(() => {
    let active = true;
    if (respondentId)
      users
        .get(respondentId)
        .then((u) => {
          if (active)
            setPersonName(
              [u.last_name, u.first_name, u.patronymic]
                .filter(Boolean)
                .join(" ") || u.username,
            );
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [respondentId]);
  function closeAssignment() {
    if (autoNew && origin) navigate(origin, { replace: true, state: originState.returnState });
    else setAssigning(false);
  }
  function chooseBundle() {
    setEditionNotice(null);
    const choices = { ...previousChoices };
    if (selected && (selected.methodic_id in choices || Object.keys(choices).length < 20))
      choices[selected.methodic_id] = selected.id;
    changeTab("catalog", {
      key: crypto.randomUUID(), choices, direction, normVersion: versionId, normGroup: group,
    });
  }
  const guidanceAction = useGuidanceAction();
  async function assign(e) {
    e.preventDefault();
    if (busy) return;
    const confirm = guidanceAction("attempt.assign");
    setBusy(true);
    setError("");
    try {
      const a = await api.assign({
        respondent_id: person,
        version_id: versionId,
        ...(eventId ? { event_id: eventId } : { activity_type: direction }),
        request_id: requestId,
        norm_group: group || null,
      });
      confirm({ attempt: a.id, person, ...(eventDirection === "aid" ? { visit: eventId } : { event: eventId }) });
      if (workspaceEnabled && selected) markRecent(selected.methodic_id);
      navigate(`/questionnaires/${a.id}`, { replace: !!(autoNew && origin), state: origin ? originState : undefined });
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  async function changeStatus() {
    const epoch = tabEpoch.current;
    setBusy(true);
    setStatusError("");
    try {
      await api.versionStatus(
        confirm.id,
        confirm.status === "published" ? "retired" : "published",
        confirm.checksum,
      );
      setRefresh((x) => x + 1);
      if (epoch !== tabEpoch.current) return;
      if (confirm.status !== "published") {
        setEditionNotice(confirm.id);
        setEditor(null);
      }
      setConfirm(null);
      setSuccess(
        confirm.status === "published"
          ? "Редакцію архівовано."
          : "Редакцію активовано.",
      );
    } catch (e) {
      if (epoch === tabEpoch.current) setStatusError(e.message);
    } finally {
      if (epoch === tabEpoch.current) setBusy(false);
    }
  }
  function confirmVersion(v) {
    setStatusError("");
    setConfirm(v);
  }
  async function downloadDefinition(v) {
    const epoch = tabEpoch.current;
    setBusy(true);
    setError("");
    try {
      const definition = await api.definition(v.id);
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(definition, null, 2)], {
          type: "application/json",
        }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = `${v.code}-${v.version}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      if (epoch === tabEpoch.current) setError(e.message);
    } finally {
      if (epoch === tabEpoch.current) setBusy(false);
    }
  }
  async function importFile(e) {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    const epoch = tabEpoch.current;
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      if (file.size > 3_000_000)
        throw new Error("Розмір JSON повинен бути меншим за 3 МБ");
      const definition = JSON.parse(await file.text());
      if (epoch !== tabEpoch.current) return;
      const methodic = methodics.find((m) => m.id === definition?.methodic_id);
      if (!methodic || methodic.manual_test_restriction)
        throw new Error(
          methodic?.manual_test_restriction ||
            "Оберіть активну методику каталогу.",
        );
      setEditor({ manual: true, definition: manualDefinition(definition) });
    } catch (e) {
      if (epoch === tabEpoch.current) setError(e.message);
    } finally {
      if (epoch === tabEpoch.current) setBusy(false);
    }
  }
  async function duplicate(v) {
    const epoch = tabEpoch.current;
    setBusy(true);
    setError("");
    try {
      if (v.authoring && v.status === "draft") {
        const draft = await api.manualDraft(v.id);
        if (epoch !== tabEpoch.current) return;
        setEditor({
          manual: true,
          definition: draft.definition,
          versionId: draft.id,
          checksum: draft.checksum,
          authoring: draft.authoring,
          issues: draft.issues,
        });
        return;
      }
      const d = await api.definition(v.id);
      if (epoch !== tabEpoch.current) return;
      if (!["weighted_sum_v1", "weighted_sum_v2"].includes(d.scoring.engine))
        throw new Error(
          "Ця методика має спеціальний алгоритм. Нову редакцію потрібно готувати з її джерела та перевіреного адаптера, щоб зберегти норми й поправки.",
        );
      setEditor({
        manual: v.status !== "draft",
        definition: v.status === "draft" ? d : manualDefinition(d),
        versionId: v.status === "draft" ? v.id : undefined,
        checksum: v.checksum,
      });
    } catch (e) {
      if (epoch === tabEpoch.current) setError(e.message);
    } finally {
      if (epoch === tabEpoch.current) setBusy(false);
    }
  }
  const filtered = catalog.filter(
    (v) =>
      (!versionFilter || v.status === versionFilter) &&
      `${v.title} ${editionLabel(v.version)} ${v.version} ${v.code}`
        .toLocaleLowerCase()
        .includes(search.toLocaleLowerCase()),
  );
  return (
    <div className="page qt-page">
      {origin && originState?.returnState?.reopenEvent?.testPerson && !assigning && (
        <button className="btn ghost qt-no-print" style={{ alignSelf: "flex-start" }}
          onClick={() => navigate(origin, { replace: true, state: originState.returnState })}>
          <Icon name="arrow" size={16} /> До заходу
        </button>
      )}
      <GuideSlot ambient goals="test" number={1} enabled={tab === "attempts" && !assigning && !guidance?.run?.goal.reviewExisting}
        action="Натисніть «Призначити тестування» або відкрийте потрібний запис у списку." target="test.new" />
      <div className="qt-page-heading">
        <div>
          <h1 className="page-title">
            {tab === "catalog"
              ? workspaceEnabled
                ? "Каталог методик"
                : "Опитувальники"
              : "Призначені тестування"}
          </h1>
          <p>
            {respondentId
              ? personName || "Тестування обраного респондента"
              : tab === "catalog"
                ? "Редакції методик для проведення тестування"
                : "Призначення, проходження та результати обстежень"}
          </p>
        </div>
        {tab === "attempts" ? (
          <button
            data-guide="test.new"
            className="btn primary"
            onClick={() => {
              setAssigning(true);
              setError("");
            }}
          >
            <Icon name="plus" />
            Призначити тестування
          </button>
        ) : (
          isAdmin &&
          manualEnabled && (
            <div className="catalog-actions">
              <FilePicker compact action="Імпорт JSON" aria-label="Імпорт JSON"
                accept=".json,application/json" disabled={busy} onChange={importFile} />
              <button
                className="btn primary"
                onClick={() => setEditor({ manual: true })}
              >
                <Icon name="plus" />
                Додати електронний тест
              </button>
            </div>
          )
        )}
      </div>
      <div className="tabbar">
        <button
          className={`tab ${tab === "attempts" ? "active" : ""}`}
          disabled={busy}
          onClick={() => {
            changeTab("attempts");
            setSearch("");
          }}
        >
          Призначення
        </button>
        <button
          className={`tab ${tab === "catalog" ? "active" : ""}`}
          disabled={busy}
          onClick={() => {
            changeTab("catalog");
            setSearch("");
          }}
        >
          {workspaceEnabled ? "Каталог методик" : "Опитувальники"}
        </button>
      </div>
      {(catalogError || error) && !assigning && (
        <p role="alert" className="ef-error">
          {catalogError || error}
        </p>
      )}
      {success && (
        <p role="status" className="qt-success">
          {success}
        </p>
      )}
      {visitedAttempts && (
        <div hidden={tab !== "attempts"}>
          <AttemptList respondentId={respondentId} refresh={refresh} />
        </div>
      )}
      {tab === "catalog" && workspaceEnabled && (
        <MethodicLibrary
          key={originState?.bundle?.key || "library"}
          bundle={originState?.bundle}
          catalog={catalog}
          methodics={methodics}
          loading={loading}
          respondentId={respondentId}
          isAdmin={isAdmin}
          authoringEnabled={manualEnabled}
          editionNotice={editionNotice}
          clearEditionNotice={() => setEditionNotice(null)}
          eventId={eventId}
          eventDirection={eventDirection}
          onAssign={(v, choices = {}) => {
            setPreviousChoices(choices);
            setVersionId(v.id);
            setGroup("");
            setRequestId(crypto.randomUUID());
            setError("");
            setAssigning(true);
          }}
          onEdit={duplicate}
          onCreate={(methodic) => setEditor({ manual: true, methodic })}
          onExport={downloadDefinition}
          onStatus={confirmVersion}
        />
      )}
      {tab === "catalog" && !workspaceEnabled && (
        <>
          <div className="qt-toolbar">
            <label className="field">
              <span className="field-label">Пошук методики</span>
              <input
                className="input"
                placeholder="Назва або редакція"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">Статус редакції</span>
              <select
                className="select"
                value={versionFilter}
                onChange={(e) => setVersionFilter(e.target.value)}
              >
                <option value="">Усі редакції</option>
                {Object.entries(versionStatuses).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {loading ? (
            <p role="status">Завантаження каталогу…</p>
          ) : !filtered.length ? (
            <div className="qt-empty">
              <h2>Опитувальників не знайдено</h2>
              <p>Змініть фільтри або додайте перевірену редакцію методики.</p>
            </div>
          ) : (
            <>
              <div className="qt-table-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Назва методики</th>
                      <th>Редакція</th>
                      <th>Запитання</th>
                      <th>Статус</th>
                      <th>Дія</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((v) => (
                      <tr key={v.id}>
                        <td>
                          <button
                            className="table-link"
                            onClick={() =>
                              setExpanded(expanded === v.id ? null : v.id)
                            }
                          >
                            {v.title}
                          </button>
                          {v.publication_hold && (
                            <p className="hint">{v.publication_hold}</p>
                          )}
                          {v.warnings.length > 0 && (
                            <small className="sub">
                              Є методичні зауваження
                            </small>
                          )}
                        </td>
                        <td>{editionLabel(v.version)}</td>
                        <td>{v.total}</td>
                        <td>
                          <Status value={v.status} />
                        </td>
                        <td>
                          <button
                            className="btn ghost small"
                            onClick={() =>
                              setExpanded(expanded === v.id ? null : v.id)
                            }
                          >
                            Докладніше
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="hint">
                Показано {filtered.length} редакцій. Нові редакції не змінюють
                попередні результати.
              </p>
            </>
          )}
          {catalog
            .filter((v) => v.id === expanded)
            .map((v) => (
              <section className="qt-panel" key={v.id}>
                <h2>{v.title}</h2>
                <dl className="qt-assignment-summary">
                  <div>
                    <dt>Редакція</dt>
                    <dd>{editionLabel(v.version)}</dd>
                  </div>
                  <div>
                    <dt>Запитання</dt>
                    <dd>{v.total}</dd>
                  </div>
                  <div>
                    <dt>Статус</dt>
                    <dd>
                      <Status value={v.status} />
                    </dd>
                  </div>
                </dl>
                <h3>Джерело методики</h3>
                <p>{v.source}</p>
                {v.publication_hold && (
                  <p className="hint">{v.publication_hold}</p>
                )}
                {v.warnings.length > 0 && (
                  <div className="qt-notice">
                    <strong>Умови застосування редакції</strong>
                    {v.warnings.map((w) => (
                      <p key={w}>{w}</p>
                    ))}
                  </div>
                )}
                <div className="catalog-actions">
                  {v.status === "published" && !v.publication_hold && (
                    <button
                      className="btn primary"
                      onClick={() => {
                        setVersionId(v.id);
                        setGroup("");
                        setRequestId(crypto.randomUUID());
                        setError("");
                        setAssigning(true);
                      }}
                    >
                      Призначити респонденту
                    </button>
                  )}
                  {isAdmin && (
                    <>
                      <button
                        className="btn ghost"
                        disabled={
                          busy ||
                          v.packaged ||
                          (!manualEnabled &&
                            (v.authoring || v.status !== "draft")) ||
                          !!methodics.find((m) => m.id === v.methodic_id)
                            ?.manual_test_restriction
                        }
                        onClick={() => duplicate(v)}
                      >
                        {v.status === "draft"
                          ? "Редагувати чернетку"
                          : "Нова редакція"}
                      </button>
                      <button
                        className="btn ghost"
                        disabled={busy || (v.authoring && v.status === "draft")}
                        onClick={() => downloadDefinition(v)}
                      >
                        Експорт JSON
                      </button>
                      <button
                        className="btn ghost"
                        disabled={
                          busy ||
                          (v.status !== "published" &&
                            (!!v.publication_hold ||
                              !!(
                                v.authoring &&
                                (!manualEnabled || !v.authoring.checked)
                              )))
                        }
                        onClick={() => confirmVersion(v)}
                      >
                        {v.status === "published" ? "Архівувати" : "Активувати"}
                      </button>
                    </>
                  )}
                </div>
              </section>
            ))}
          {isAdmin && (
            <details className="catalog-details">
              <summary>Формат імпорту та каталог методик</summary>
              <div className="catalog-details-content">
                <p className="hint">
                  JSON до 3 МБ: одиничні відповіді та зважені суми. Усі нові
                  редакції спочатку зберігаються як чернетки. Методики зі
                  спеціальними нормами мають власний перевірений алгоритм.
                </p>
                <button
                  className="btn ghost"
                  onClick={() => navigate("/testing?tab=methodics")}
                >
                  Відкрити каталог методик
                </button>
                <details>
                  <summary>Ідентифікатори для імпорту</summary>
                  {methodics.map((m) => (
                    <p key={m.id}>
                      {m.name}
                      <br />
                      <code>{m.id}</code>
                    </p>
                  ))}
                </details>
              </div>
            </details>
          )}
        </>
      )}
      {assigning && (
        <AdaptiveDrawer
          title="Призначити тестування" guideTopic="assign" guideCapabilities={{ testAssign: true, bundleAssign: workspaceEnabled }}
          busy={busy}
          onClose={closeAssignment}
        >
          <form className="drawer-body" onSubmit={assign}>
            <GuideSlot ambient goals={eventId ? "visit screen test" : "test"} number={null}
              person={person} visit={eventId} event={eventId} detailsTopic="assign"
              target={loading ? undefined : catalogError ? "assign.retry" : noEditions ? "assign.cancel"
                : error || !person ? undefined : !versionId ? "assign.version"
                : Object.keys(selected?.norm_groups || {}).length && !group ? "assign.norm" : "assign.confirm"}
              step={noEditions ? "assign.empty" : undefined}
              action={loading ? "Завантажуємо перелік електронних редакцій…"
                : catalogError ? "Не вдалося завантажити перелік. Натисніть «Спробувати ще раз» або «Скасувати»."
                : noEditions ? undefined
                : error ? "Перевірте повідомлення у формі й повторіть ту саму дію."
                : !person ? "Знайдіть і виберіть респондента."
                : !versionId ? "Оберіть «Методика та редакція». Для кількох методик натисніть «Обрати набір методик», якщо кнопка доступна."
                : Object.keys(selected?.norm_groups || {}).length && !group ? "Виберіть таблицю норм за даними респондента."
                : "Натисніть «Призначити та відкрити»."}
              expected={!loading && !catalogError && !noEditions && !error && versionId && group ? "Відкриється призначене тестування." : undefined} />
            {error && (
              <p role="alert" className="ef-error">
                {error}
              </p>
            )}
            {loading && <p role="status">Завантаження переліку редакцій…</p>}
            {catalogError && <p role="alert" className="ef-error">
              {catalogError} <button type="button" className="text-btn" data-guide="assign.retry" disabled={loading}
                onClick={() => { setCatalogError(""); setLoading(true); setRefresh((n) => n + 1); }}>Спробувати ще раз</button>
            </p>}
            {workspaceEnabled && !loading && !catalogError && !noEditions && (
              <button
                type="button"
                className="btn ghost"
                style={{ alignSelf: "flex-start" }}
                disabled={busy}
                onClick={chooseBundle}
              >
                <Icon name="book" size={16} /> Обрати набір методик
              </button>
            )}
            <RespondentPicker
              value={person}
              activeOnly
              onChange={(v) => {
                setPerson(v);
                setRequestId(crypto.randomUUID());
              }}
              disabled={!!respondentId}
            />
            <label className="field">
              <span className="field-label">Методика та редакція</span>
              <select data-guide="assign.version"
                className="select"
                disabled={loading || !!catalogError || noEditions}
                required
                value={versionId}
                onChange={(e) => {
                  setVersionId(e.target.value);
                  setGroup("");
                  setRequestId(crypto.randomUUID());
                }}
              >
                <option value="">Оберіть методику</option>
                {publishedEditions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.title} · {editionLabel(v.version)} · {v.total} запитань
                  </option>
                ))}
              </select>
            </label>
            {selected?.warnings?.length > 0 && (
              <div className="qt-notice">
                <strong>Зверніть увагу на редакцію</strong>
                {selected.warnings.map((w) => (
                  <p key={w}>{w}</p>
                ))}
              </div>
            )}
            {Object.keys(selected?.norm_groups || {}).length > 0 && (
              <label className="field">
                <span className="field-label">Таблиця норм за методикою</span>
                <select data-guide="assign.norm"
                  className="select"
                  required
                  value={group}
                  onChange={(e) => {
                    setGroup(e.target.value);
                    setRequestId(crypto.randomUUID());
                  }}
                >
                  <option value="">Оберіть за даними респондента</option>
                  {Object.entries(selected.norm_groups).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
                {selected.code === "raven" && <small className="hint">
                  Якщо дата народження невідома, оберіть «Немає відповідної вікової норми».
                </small>}
              </label>
            )}
            <label className="field">
              <span className="field-label">Напрям роботи</span>
              <select
                className="select"
                value={eventId ? eventDirection || "" : direction}
                disabled={!!eventId}
                onChange={(e) => {
                  setDirection(e.target.value);
                  setRequestId(crypto.randomUUID());
                }}
              >
                {eventId && !eventDirection && (
                  <option value="">
                    {linkedEvent?.error || "Завантаження напряму…"}
                  </option>
                )}
                {ACTIVITY_TYPES.map((a) => (
                  <option key={a.value} value={a.value}>
                    {a.label} — {a.full}
                  </option>
                ))}
              </select>
            </label>
            {noEditions && <p className="hint">Електронний тест зараз призначити неможливо. Доступність потрібної редакції уточніть в адміністратора.</p>}
            <div className="drawer-footer">
              <div />
              <div className="actions">
                <button
                  className="btn ghost"
                  type="button"
                  disabled={busy}
                  data-guide="assign.cancel"
                  onClick={closeAssignment}
                >
                  Скасувати
                </button>
                <button
                  className="btn primary"
                  data-guide="assign.confirm"
                  disabled={busy || loading || !!catalogError || !person || selected?.status !== "published"}
                >
                  {busy ? "Збереження…" : "Призначити та відкрити"}
                </button>
              </div>
            </div>
          </form>
        </AdaptiveDrawer>
      )}
      {editor && (
        <QuestionnaireEditor
          methodics={methodics}
          definition={editor.definition}
          versionId={editor.versionId}
          checksum={editor.checksum}
          manual={editor.manual}
          authoring={editor.authoring}
          initialMethodic={editor.methodic}
          initialIssues={editor.issues}
          onClose={() => setEditor(null)}
          onSaved={(result) => {
            if (!editor.manual) {
              setEditor(null);
              setSuccess("Чернетку збережено. Перевірте її перед активацією.");
            } else if (result?.id) setEditionNotice(result.id);
            setRefresh((x) => x + 1);
          }}
          onActivate={confirmVersion}
        />
      )}
      {confirm && (
        <ConfirmDialog
          title={
            confirm.status === "published"
              ? "Архівувати редакцію?"
              : "Активувати редакцію?"
          }
          message={
            confirm.status === "published"
              ? "Нові призначення стануть недоступні. Наявні спроби та результати збережуться."
              : confirm.authoring
                ? `${confirm.title} · ${confirm.version} · ${confirm.total} запитань. Після активації редакцію можна буде призначити.`
                : `Редакція стане доступною для призначення. Перевірте джерело та ключі. ${confirm.warnings.join(" ")}`
          }
          disabled={busy}
          onConfirm={changeStatus}
          onCancel={() => setConfirm(null)}
        >
          {confirm.authoring && confirm.status !== "published" && (
            <p className="hint">
              Джерело · {confirm.source}
              <br />
              Контрольний приклад · {confirm.authoring.reference}
            </p>
          )}
          {statusError && (
            <p className="ef-error" role="alert">
              {statusError}
            </p>
          )}
        </ConfirmDialog>
      )}
    </div>
  );
}

function AnswerTable({ data }) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  if (!data) return <p className="hint">Завантаження відповідей…</p>;
  const rows = data.items.map((q, i) => ({ ...q, number: i + 1 }));
  const filtered = rows.filter((q) =>
    `${q.number} ${q.text} ${q.label || ""}`
      .toLocaleLowerCase()
      .includes(query.toLocaleLowerCase()),
  );
  const table = (items) => (
    <div className="qt-table-wrap">
      <table className="tbl qt-answer-table">
        <thead>
          <tr>
            <th>№</th>
            <th>Запитання</th>
            <th>Відповідь</th>
            {data.timing_available && <th>Час відповіді</th>}
          </tr>
        </thead>
        <tbody>
          {items.map((q) => (
            <tr key={q.question_id}>
              <td>{q.number}</td>
              <td>{q.text}</td>
              <td>{q.label ?? "Без відповіді"}</td>
              {data.timing_available && (
                <td
                  className={
                    q.timing_quality === "measured" &&
                    (q.seconds < 3 || q.seconds > 15)
                      ? "qt-time-flag"
                      : undefined
                  }
                >
                  {q.seconds == null
                    ? "Не зафіксовано"
                    : `${q.seconds.toLocaleString("uk-UA", { maximumFractionDigits: 6 })} с`}
                  {q.timing_quality === "interrupted"
                    ? " · з перервою"
                    : q.seconds != null && q.seconds < 3
                      ? " · менше 3 с"
                      : q.seconds > 15
                        ? " · понад 15 с"
                        : ""}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  return (
    <>
      <p className="hint">
        {data.timing_available
          ? "Час від показу запитання до підтвердження відповіді."
          : "Час окремих відповідей у цій спробі не зафіксовано."}
      </p>
      <div className="qt-no-print">
        <div className="qt-toolbar">
          <label className="field">
            <span className="field-label">Пошук у відповідях</span>
            <input
              className="input"
              placeholder="Текст, номер запитання або відповідь"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
            />
          </label>
        </div>
        {filtered.length ? (
          table(filtered.slice((page - 1) * 20, page * 20))
        ) : (
          <p className="qt-empty">За цим пошуком відповідей не знайдено.</p>
        )}
        <div className="qt-pagination">
          <span>
            {filtered.length
              ? `${(page - 1) * 20 + 1}–${Math.min(page * 20, filtered.length)} із ${filtered.length}`
              : "0 відповідей"}
          </span>
          <div>
            <button
              className="btn ghost small"
              disabled={page === 1}
              onClick={() => setPage((p) => p - 1)}
            >
              ← Попередня
            </button>
            <button
              className="btn ghost small"
              disabled={page * 20 >= filtered.length}
              onClick={() => setPage((p) => p + 1)}
            >
              Наступна →
            </button>
          </div>
        </div>
      </div>
      <div className="qr-export-only">{table(rows)}</div>
    </>
  );
}
export function AttemptResultPage({ currentUser, onOpenEvent }) {
  const guidance = useGuidance();
  const guidanceAction = useGuidanceAction();
  const { enabled: workspaceEnabled } = useClinicalWorkflow();
  const location = useLocation();
  const { id } = useParams(),
    navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState(null),
    [error, setError] = useState(""),
    [conclusion, setConclusion] = useState(""),
    [observations, setObservations] = useState("");
  const [saved, setSaved] = useState(false),
    [reason, setReason] = useState(""),
    [confirm, setConfirm] = useState(false),
    [launchConfirm, setLaunchConfirm] = useState(false),
    [busy, setBusy] = useState(false);
  const [launchContext, setLaunchContext] = useState(null);
  const [contextRetry, setContextRetry] = useState(0);
  const sectionNav = useRef(null);
  const [answerRetry, setAnswerRetry] = useState(0);
  const [answersRequested, setAnswersRequested] = useState(false);
  const [tab, setTab] = useState("scales"),
    [answers, setAnswers] = useState(null),
    [answerError, setAnswerError] = useState(""),
    [exporting, setExporting] = useState(false),
    [includeAnswers, setIncludeAnswers] = useState(false);
  useEffect(() => {
    let active = true;
    api
      .detail(id)
      .then((d) => {
        if (active) {
          setData(d);
          setConclusion(d.conclusion || "");
          setObservations(d.observations || "");
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [id]);
  useEffect(() => {
    if (!data?.calculation || !answersRequested || answers) return;
    let active = true;
    api
      .answers(id)
      .then((d) => {
        if (active) {
          setAnswers(d);
          setAnswerError("");
        }
      })
      .catch((e) => {
        if (active) setAnswerError(e.message);
      });
    return () => {
      active = false;
    };
  }, [id, answersRequested, answerRetry, answers, data?.calculation]);
  const activeAttempt = !!data && data.id === id && isActiveAttempt(data);
  useEffect(() => {
    if (!activeAttempt) return;
    let active = true;
    workflow.attemptAssessment(id).then(
      (assessment) => {
        if (active) setLaunchContext({ assessment });
      },
      (e) => {
        if (active) setLaunchContext({ error: e.message });
      },
    );
    return () => { active = false; };
  }, [activeAttempt, id, contextRetry]);
  useEffect(() => {
    if (!data?.calculation || typeof IntersectionObserver === "undefined")
      return;
    const root = document.querySelector(".content");
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((entry) => entry.isIntersecting);
        if (!visible.length) return;
        const section = visible[0].target.id.replace("result-", "");
        setTab(section);
        if (section === "answers") setAnswersRequested(true);
      },
      { root, rootMargin: "-72px 0px -55% 0px", threshold: 0 },
    );
    for (const section of ["scales", "conclusion", "answers"]) {
      const element = document.getElementById(`result-${section}`);
      if (element) observer.observe(element);
    }
    return () => observer.disconnect();
  }, [data?.calculation]);
  const dirty =
    !!data &&
    (conclusion !== (data.conclusion || "") ||
      observations !== (data.observations || ""));
  useEffect(() => {
    if (!dirty) return;
    const prevent = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", prevent);
    return () => window.removeEventListener("beforeunload", prevent);
  }, [dirty]);
  async function action(cancel = false) {
    const confirm = guidanceAction("attempt.review");
    const screeningConfirmed = guidanceAction("screen.result");
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      const d = cancel
        ? await api.cancel(id, { revision: data.revision, reason })
        : await api.review(id, {
            revision: data.revision,
            conclusion,
            observations: observations || null,
          });
      if (!cancel && specialistStatus(d) === "conclusion_recorded") confirm({ attempt: id, person: d.respondent_id, visit: d.care_visit_id });
      if (!cancel && specialistStatus(d) === "conclusion_recorded" && d.screening_source?.event_id) screeningConfirmed({ event: d.screening_source.event_id, result: id });
      setData(d);
      setConclusion(d.conclusion || "");
      setObservations(d.observations || "");
      setConfirm(false);
      setSaved(!cancel);
      if (cancel && d.activity_type === "screening") {
        if (location.state?.returnState?.reopenEvent?.testPerson || (!origin && d.screening_source))
          back(d);
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function launch() {
    setBusy(true);
    setError("");
    const state = location.state;
    const assessmentId = launchContext.assessment?.id;
    const originState = assessmentId && state?.returnTo === `/assessments/${assessmentId}`
      ? state.returnState
      : state;
    try {
      await supervised.launch(id, handoffOrigin(originState, data.care_visit_id));
    } catch (e) {
      setLaunchConfirm(false);
      setError(e.message);
      if (e.status === 409) {
        setLaunchContext(null);
        try {
          setData(await api.detail(id));
          setContextRetry((n) => n + 1);
        } catch (refreshError) {
          setLaunchContext({ error: refreshError.message });
        }
      }
      setBusy(false);
    }
  }
  const assessment = launchContext?.assessment;
  const canLaunch = launchContext && !launchContext.error &&
    (!assessment || assessment.next_attempt_id === id);
  function openAssessment() {
    const path = `/assessments/${assessment.id}`;
    if (location.state?.returnTo === path) {
      navigate(path, { state: location.state.returnState });
    } else {
      navigate(path, { state: location.state });
    }
  }
  async function printReport() {
    setBusy(true);
    setError("");
    try {
      if (includeAnswers && !answers) setAnswers(await api.answers(id));
      setExporting(false);
      setBusy(false);
      requestAnimationFrame(() => requestAnimationFrame(() => window.print()));
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  const setResultTab = useCallback((value) => {
    setTab(value);
    if (value === "answers") setAnswersRequested(true);
    const target = document.getElementById(`result-${value}`);
    const reduced = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const behavior = reduced ? "auto" : "smooth";
    const scrollRoot = target?.closest(".content");
    if (scrollRoot) {
      const navHeight =
        sectionNav.current?.getBoundingClientRect().height || 56;
      const top =
        scrollRoot.scrollTop +
        target.getBoundingClientRect().top -
        scrollRoot.getBoundingClientRect().top -
        navHeight -
        16;
      scrollRoot.scrollTo({ top: Math.max(0, top), behavior });
    } else target?.scrollIntoView?.({ behavior, block: "start" });
    target?.focus?.({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!workspaceEnabled || !data?.calculation) return;
    const section = params.get("section");
    if (!["scales", "conclusion", "answers"].includes(section)) return;
    const frame = requestAnimationFrame(() => setResultTab(section));
    return () => cancelAnimationFrame(frame);
  }, [workspaceEnabled, data?.id, data?.calculation, params, setResultTab]);
  const duration =
    data?.started_at && data?.submitted_at
      ? Math.max(
          0,
          Math.round(
            (new Date(data.submitted_at) - new Date(data.started_at)) / 1000,
          ),
        )
      : null;
  const origin = safeReturn(location.state?.returnTo, null);
  const visitPath = data?.care_visit_id
    ? `/care/visits/${data.care_visit_id}`
    : null;
  const linkedEvent = !origin && !visitPath && onOpenEvent && data?.event_id;
  const fromScreening = !!location.state?.returnState?.reopenEvent?.testPerson;
  const toScreening = fromScreening || (!origin && !!data?.screening_source);
  function back(record = data) {
    if (record && specialistStatus(record) === "conclusion_recorded" && record.care_visit_id)
      guidanceAction("attempt.review")({ visit: record.care_visit_id, attempt: id });
    if (record && specialistStatus(record) === "conclusion_recorded" && record.screening_source?.event_id)
      guidanceAction("screen.result")({ event: record.screening_source.event_id, result: id });
    if (fromScreening || (!origin && record?.screening_source)) {
      navigate(origin || "/planning?activity=screening", {
        state: screeningReturn(
          record?.screening_source, location.state?.returnState, record?.status === "scored", record?.id,
        ),
      });
      return;
    }
    if (linkedEvent && data?.activity_type !== "screening") onOpenEvent(linkedEvent);
    else navigate(origin || visitPath || "/questionnaires", {
      state: origin ? location.state?.returnState : undefined,
    });
  }
  return (
    <div
      id="questionnaire-result"
      className={`page qt-page qt-result-page ${workspaceEnabled ? "workspace-result" : ""}`}
    >
      <UnsavedNavigationGuard when={dirty} />
      {data?.calculation && !guidance?.run && guidance && (
        <button type="button" className="btn ghost small" onClick={() => guidance.start(
          data.care_visit_id
            ? { ...goals.find((goal) => goal.id === "visit"), title: "Звірити результат тестування у прийомі", testOnly: true }
            : goals.find((goal) => goal.id === (data.screening_source?.event_id ? "screen" : "test")),
          { visit: data.care_visit_id, event: data.screening_source?.event_id, person: data.respondent_id, attempt: id, result: id },
          specialistStatus(data) === "conclusion_recorded" ? { [data.screening_source?.event_id ? "screen.result" : "attempt.review"]: true } : {},
        )}>{specialistStatus(data) === "conclusion_recorded" ? "Продовжити настанову з повернення" : "Продовжити настанову з оцінки"}</button>
      )}
      <GuideSlot ambient goals="paper" number={4} enabled={data?.source_mode === "paper" && !!data.calculation}
        record="result" recordId={id} person={data?.respondent_id} target="attempt.back"
        action="Звірте людину й показники з бланком. Кнопка повернення відкриє попередній екран." />
      <GuideSlot ambient goals="visit screen" number={8} enabled={!!(data?.care_visit_id || data?.screening_source?.event_id) && data && specialistStatus(data) === "conclusion_recorded" && !dirty}
        visit={data?.care_visit_id} event={data?.screening_source?.event_id} record="attempt" recordId={id} target="attempt.back"
        action="Натисніть кнопку повернення над результатом." expected={data?.care_visit_id ? "Відкриється вихідний прийом." : "Відкриється вихідний захід."} />
      <button data-guide="attempt.back"
        className="btn ghost qt-no-print"
        style={{ alignSelf: "flex-start" }}
        onClick={() => back()}
      >
        <Icon name="arrow" size={16} />
        {((toScreening && data?.screening_source) || (linkedEvent && data?.activity_type !== "screening"))
          ? "До заходу"
          : origin && location.state?.fromReport
            ? "До звіту"
            : !origin && visitPath
              ? "До прийому"
              : origin || workspaceEnabled
                ? "Повернутися"
                : "До призначень"}
      </button>
      {error && (
        <p role="alert" className="ef-error">
          {error}
        </p>
      )}
      {!data && !error && <p role="status">Завантаження тестування…</p>}
      {data && (
        <>
          <div className="qt-page-heading qr-heading">
            <div>
              <Status value={data.status} />
              <h1 className="page-title">
                {data.calculation
                  ? "Результат тестування"
                  : "Призначене тестування"}
              </h1>
              <p>{data.title}</p>
              <GuideTrigger topic={data.calculation ? "results" : "handoff"} capabilities={{ assessmentWrite: Boolean(data.calculation) }} />
            </div>
            {data.calculation && (
              <div className="qr-actions">
                <button
                  className="btn ghost"
                  onClick={() =>
                    navigate(
                      workspaceEnabled
                        ? `/respondents/${data.respondent_id}`
                        : `/respondents?dossier=${data.respondent_id}`,
                      {
                        state: {
                          returnTo: location.pathname + location.search,
                        },
                      },
                    )
                  }
                >
                  Досьє респондента
                </button>
                <button
                  className="btn primary"
                  onClick={() => setExporting(true)}
                >
                  <Icon name="download" size={17} />
                  Друк / PDF
                </button>
              </div>
            )}
          </div>
          {!data.calculation && (
            <dl className="qt-assignment-summary">
              <div>
                <dt>Респондент</dt>
                <dd>
                  <button
                    className="table-link"
                    onClick={() =>
                      navigate(
                        workspaceEnabled
                          ? `/respondents/${data.respondent_id}`
                          : `/respondents?dossier=${data.respondent_id}`,
                        {
                          state: {
                            returnTo: location.pathname + location.search,
                          },
                        },
                      )
                    }
                  >
                    {data.respondent_name}
                  </button>
                </dd>
              </div>
              <div>
                <dt>Редакція</dt>
                <dd>{editionLabel(data.version)}</dd>
              </div>
              <div>
                <dt>Відповіді</dt>
                <dd>
                  {data.answered} із {data.total}
                </dd>
              </div>
              <div>
                <dt>Призначено</dt>
                <dd>{date(data.created_at)}</dd>
              </div>
              <div>
                <dt>Психолог</dt>
                <dd>{data.assigned_by_name}</dd>
              </div>
              <div>
                <dt>Норми</dt>
                <dd>{data.norm_group_label || "Не застосовуються"}</dd>
              </div>
            </dl>
          )}
          {data.calculation && (
            <>
              {workspaceEnabled && <ResultOverview data={data} />}
              <div className="qt-result-context">
                <strong>{data.respondent_name}</strong>
                {data.test_date && <span>Обстеження {fmtDate(data.test_date)}</span>}
                <span>{data.source_mode === "paper" ? "Внесено" : "Завершено"} {date(data.submitted_at)}</span>
                <span className="qt-no-print">{reviewLabels[specialistStatus(data)]}</span>
                {duration !== null && (
                  <span>
                    Час сеансу: {Math.floor(duration / 60)} хв {duration % 60} с
                  </span>
                )}
              </div>
              <nav
                className="tabbar result-section-nav"
                ref={sectionNav}
                aria-label="Розділи результату"
              >
                <button
                  className={`tab ${tab === "scales" ? "active" : ""}`}
                  aria-controls="result-scales"
                  aria-current={tab === "scales" ? "location" : undefined}
                  onClick={() => setResultTab("scales")}
                >
                  Шкали
                </button>
                <button
                  className={`tab ${tab === "conclusion" ? "active" : ""}`}
                  aria-controls="result-conclusion"
                  aria-current={tab === "conclusion" ? "location" : undefined}
                  onClick={() => setResultTab("conclusion")}
                >
                  Висновки
                </button>
                <button
                  className={`tab ${tab === "answers" ? "active" : ""}`}
                  aria-controls="result-answers"
                  aria-current={tab === "answers" ? "location" : undefined}
                  onClick={() => setResultTab("answers")}
                >
                  Відповіді на запитання
                </button>
              </nav>
              <p className="hint qr-session-duration-note">
                Час сеансу включає перерви.
              </p>
              <QuestionnaireReport
                data={data}
                showTechnical={currentUser?.role === "admin"}
              />
              <section
                id="result-conclusion"
                tabIndex={-1}
                className="result-section-anchor result-conclusions"
                aria-labelledby="result-conclusion-title"
              >
                <h2 id="result-conclusion-title">Висновки</h2>
                {data.calculation.conclusions && (
                  <section className="qt-panel qr-automatic-conclusions">
                    <h2>Автоматизовані висновки</h2>
                    <p className="hint">
                      За правилами збереженої редакції. Підсумкову оцінку
                      формулює психолог.
                    </p>
                    {data.calculation.conclusions.length ? (
                      data.calculation.conclusions.map((c) => (
                        <article key={c.id}>
                          <h3>{c.title}</h3>
                          <p className="preserve-lines">{c.text}</p>
                        </article>
                      ))
                    ) : (
                      <p>
                        Для цих показників немає висновку за заданими умовами.
                      </p>
                    )}
                  </section>
                )}

                <form
                  className="qt-panel qr-review"
                  onSubmit={(e) => {
                    e.preventDefault();
                    action();
                  }}
                >
                  <GuideSlot ambient goals="visit screen test" number={null} detailsTopic="results" enabled={specialistStatus(data) !== "conclusion_recorded" || dirty}
                    visit={data.care_visit_id} event={data.screening_source?.event_id} record="attempt" recordId={id} bindRecord
                    target={dirty && conclusion.trim() ? "review.save" : "review.text"}
                    action={dirty && conclusion.trim() ? "Натисніть «Зберегти оцінку»." : "Внесіть власний висновок у поле «Висновок психолога»."} />
                  <h2>Оцінка психолога</h2>
                  <p className="hint">
                    Окремий висновок з урахуванням шкал, умов обстеження та
                    бесіди.
                  </p>
                  <label className="field">
                    <span className="field-label">Додаткові спостереження</span>
                    <textarea
                      className="textarea"
                      rows={3}
                      maxLength={1500}
                      value={observations}
                      onChange={(e) => {
                        setObservations(e.target.value);
                        setSaved(false);
                      }}
                      placeholder="Умови проходження, стан респондента та важливі обставини"
                    />
                    <small className="hint">{observations.length} / 1500</small>
                  </label>
                  <label className="field">
                    <span className="field-label">Висновок психолога</span>
                    <textarea data-guide="review.text"
                      className="textarea"
                      rows={5}
                      maxLength={5000}
                      required
                      value={conclusion}
                      onChange={(e) => {
                        setConclusion(e.target.value);
                        setSaved(false);
                      }}
                    />
                    <small className="hint">{conclusion.length} / 5000</small>
                  </label>
                  <div className="qr-review-footer">
                    <p className="hint">
                      {dirty
                        ? "Є незбережені зміни"
                        : specialistStatus(data) === "conclusion_recorded"
                          ? `Збережено ${date(data.reviewed_at)} · ${data.reviewed_by_name || "Психолог"}`
                          : "Висновок ще не внесено"}
                    </p>
                    <button
                      className="btn primary"
                      data-guide="review.save"
                      disabled={busy || !conclusion.trim() || !dirty}
                    >
                      {busy ? "Збереження…" : "Зберегти оцінку"}
                    </button>
                  </div>
                  <GuideSlot ambient goals="test" number={4} enabled={specialistStatus(data) === "conclusion_recorded" && !dirty}
                    record="attempt" recordId={id} target="attempt.back" targetScope="questionnaire-result"
                    action="Оцінку збережено. Поверніться до списку або картки, з якої відкрили тест." />
                  {saved && (
                    <p className="qt-success" role="status">
                      Спостереження та висновок збережено.
                    </p>
                  )}
                </form>
                <section className="qr-export-only">
                  <h2>Оцінка психолога</h2>
                  <h3>Додаткові спостереження</h3>
                  <p className="preserve-lines">
                    {data.observations || "Не внесено"}
                  </p>
                  <h3>Висновок психолога</h3>
                  <p className="preserve-lines">
                    {data.conclusion || "Не внесено"}
                  </p>
                  <p>
                    Призначив психолог: {data.assigned_by_name}.
                  </p>
                  {data.reviewed_by_name && specialistStatus(data) === "conclusion_recorded" && (
                    <p>Висновок зберіг: {data.reviewed_by_name} · {date(data.reviewed_at)}</p>
                  )}
                  <div className="qr-export-metadata">
                    <p>Джерело: {reportSourceLabel(data.source)}</p>
                    {currentUser?.role === "admin" && data.checksum && (
                      <p className="qr-edition-checksum">
                        Контрольна сума редакції: {data.checksum}
                      </p>
                    )}
                    <p>
                      {data.norm_group_label || "Без нормативного перетворення"}
                      . Час сеансу:{" "}
                      {duration === null
                        ? "Не визначено"
                        : `${Math.floor(duration / 60)} хв ${duration % 60} с`}
                      .
                    </p>
                  </div>
                </section>
              </section>
              <section
                id="result-answers"
                tabIndex={-1}
                aria-labelledby="result-answers-title"
                className={`qr-answer-section result-section-anchor ${includeAnswers ? "" : "qr-no-print-answers"}`}
              >
                <h2 id="result-answers-title">Відповіді на запитання</h2>
                {answerError ? (
                  <p className="ef-error" role="alert">
                    {answerError}{" "}
                    <button
                      type="button"
                      className="text-btn"
                      onClick={() => {
                        setAnswerError("");
                        setAnswerRetry((n) => n + 1);
                      }}
                    >
                      Повторити
                    </button>
                  </p>
                ) : answers || answersRequested ? (
                  <AnswerTable data={answers} />
                ) : (
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={() => setAnswersRequested(true)}
                  >
                    Показати відповіді
                  </button>
                )}
              </section>
            </>
          )}
          {isActiveAttempt(data) && (
            <>
              {data.run_hold ? (
                <p className="qt-notice" role="status">{data.run_hold}</p>
              ) : !launchContext ? (
                <p role="status" className="hint">Перевіряємо доступний крок тестування…</p>
              ) : launchContext.error ? (
                <p role="alert" className="ef-error">
                  {launchContext.error}{" "}
                  <button className="text-btn" onClick={() => {
                    setLaunchContext(null);
                    setContextRetry((n) => n + 1);
                  }}>Повторити перевірку</button>
                </p>
              ) : assessment && !canLaunch ? (
                <section className="qt-launch-panel">
                  <GuideSlot ambient goals="test" detailsTopic="assign" number={null} target="attempt.bundle"
                    action="Відкрийте набір, щоб перейти до доступної методики." />
                  <div>
                    <h2>{assessment.name}</h2>
                    <p>Методика {assessment.items.findIndex((item) => item.id === id) + 1} із {assessment.total}</p>
                    <p className="hint">Поточний крок і результати доступні в картці набору.</p>
                    <button data-guide="attempt.bundle" className="btn primary" onClick={openAssessment}>
                      Відкрити набір
                    </button>
                  </div>
                </section>
              ) : (
              <section className="qt-launch-panel">
                <GuideSlot ambient goals="visit screen test" number={null} enabled={!launchConfirm}
                  person={data.respondent_id} event={data.screening_source?.event_id}
                  visit={data.care_visit_id} record="attempt" recordId={id} bindRecord target="attempt.handoff"
                  step="handoff.launch" detailsTopic="handoff" />
                <div className="qt-launch-mark" aria-hidden="true">
                  <Icon name="play" size={32} />
                </div>
                <div>
                  <h2>
                    {data.status === "in_progress"
                      ? "Продовжити тестування"
                      : "Розпочати тестування"}
                  </h2>
                  <p>
                    Респондент: <strong>{data.respondent_name}</strong>.
                    Відкриється інструкція та запитання цієї методики.
                  </p>
                  <p className="hint">
                    Віддайте пристрій після появи «Інструкція до тестування» або запитання цієї спроби.
                  </p>
                  {assessment && (
                    <button className="text-btn" onClick={openAssessment}>У наборі · {assessment.name}</button>
                  )}
                  <button
                    className="btn primary"
                    disabled={busy}
                    data-guide="attempt.handoff"
                    onClick={() => setLaunchConfirm(true)}
                  >
                    <Icon name="play" size={17} />
                    Передати екран респонденту
                  </button>
                </div>
              </section>
              )}
              <details className="catalog-details">
                <summary>Скасування призначення</summary>
                <div className="catalog-details-content">
                  <p className="hint">
                    Скасовуйте тільки помилкове або припинене призначення.
                    Історія збережеться.
                  </p>
                  <label className="field">
                    <span className="field-label">Причина скасування</span>
                    <input
                      className="input"
                      value={reason}
                      maxLength={1000}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </label>
                  <button
                    className="btn danger"
                    disabled={busy || reason.trim().length < 3}
                    onClick={() => setConfirm(true)}
                  >
                    Скасувати призначення
                  </button>
                </div>
              </details>
            </>
          )}
          {data.status === "cancelled" && (
            <div className="qt-notice">
              Призначення скасовано. Для нового проходження створіть окреме
              тестування.
            </div>
          )}
        </>
      )}
      {params.get("saved") && (
        <p className="qt-success" role="status" onClick={() => setParams({})}>
          Результат збережено.
        </p>
      )}
      {launchConfirm && (
        <ConfirmDialog
          title="Передати екран респонденту?"
          message={`${data.respondent_name}. Віддайте пристрій, коли відкриється інструкція або запитання. Для повернення до кабінету потрібен пароль психолога.`}
          confirmText="Передати екран"
          disabled={busy}
          onConfirm={launch}
          onCancel={() => setLaunchConfirm(false)}
        />
      )}
      {confirm && (
        <ConfirmDialog
          title="Скасувати тестування?"
          message="Продовжити цю спробу буде неможливо. Історія та збережені відповіді залишаться."
          confirmText="Скасувати тестування"
          danger
          disabled={busy}
          onConfirm={() => action(true)}
          onCancel={() => setConfirm(false)}
        />
      )}
      {exporting && (
        <ConfirmDialog
          title="Друк результату / збереження PDF"
          message="Звіт міститиме шкали, зауваження до достовірності, норми та збережений висновок психолога. У вікні друку можна обрати «Зберегти як PDF»."
          confirmText="Відкрити друк"
          disabled={busy}
          onConfirm={printReport}
          onCancel={() => setExporting(false)}
        >
          <label className="check-row">
            <input
              type="checkbox"
              checked={includeAnswers}
              onChange={(e) => setIncludeAnswers(e.target.checked)}
            />
            Додати відповіді на запитання
          </label>
          {dirty && (
            <p className="qt-notice">
              Зміни висновку ще не збережено. У звіті буде остання збережена
              оцінка.
            </p>
          )}
        </ConfirmDialog>
      )}
    </div>
  );
}
