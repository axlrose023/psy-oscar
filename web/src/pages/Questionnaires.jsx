import { editionLabel } from "../lib/test-labels.js";
import { useUiFeatures } from "../lib/ui-features.js";
import useListView, { useDebouncedSearch, useLastAvailablePage } from "../hooks/useListView.js";
import AttemptDataTable from "../components/AttemptDataTable.jsx";
import { recordActivation } from "../lib/record-activation.js";
import { reportSourceLabel } from "../lib/report-presentation.js";
import { manualDefinition } from "../lib/questionnaire-authoring.js";
import { screeningReturn } from "../lib/planning-calendar.js";
import UnsavedNavigationGuard from "../components/UnsavedNavigationGuard.jsx";
import { useEffect, useState, useRef, useCallback } from "react";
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
  visitCalendarOrigin,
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
  const navigate = useNavigate();
  const { pathname, search: queryString, state } = useLocation();
  const { enabled: workspaceEnabled } = useClinicalWorkflow();
  const { features } = useUiFeatures();
  const [view, setView] = useListView(
    respondentId ? "person_attempt" : "attempt",
    { q: "", status: "", page: 1 },
  );
  const { q: search, status, page } = view;
  const query = useDebouncedSearch(search);
  const setSearch = (q) => setView({ q, page: 1 });
  const setPage = (next) =>
    setView({ page: typeof next === "function" ? next(page) : next });
  const [response, setResponse] = useState(null),
    [error, setError] = useState("");
  const [retry, setRetry] = useState(0),
    [pending, setLoading] = useState(true);
  const queryKey = JSON.stringify([page, query, status, respondentId, refresh, retry]);
  const data = search === query && response?.key === queryKey ? response.data : null;
  const loading = pending || search !== query;
  useLastAvailablePage(page, data?.total, 10, setView);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      setLoading(true);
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
          if (active) setError(e.message);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [respondentId, refresh, page, status, query, retry, queryKey]);
  function open(a) {
    onOpen?.();
    navigate(`/questionnaires/${a.id}`, {
      state: {
        returnTo: pathname + queryString,
        returnState: state,
      },
    });
  }
  return (
    <div className="qt-list">
      <div
        className={
          features.tables ? "qt-toolbar ready-filterbar" : "qt-toolbar"
        }
      >
        <label className="field">
          <span className="field-label">Пошук</span>
          <input
            className="input"
            placeholder="Респондент або методика"
            maxLength={200}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">Статус</span>
          <select
            className="select"
            value={status}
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
        {(status || search) && (
          <button
            className="btn ghost"
            onClick={() => {
              setView({ status: "", q: "", page: 1 });
            }}
          >
            Скинути фільтри
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="ef-error">
          {error}{" "}
          <button className="text-btn" onClick={() => setRetry((x) => x + 1)}>
            Повторити
          </button>
        </p>
      )}
      {loading && (
        <p className="hint" role="status">
          Завантаження тестувань…
        </p>
      )}
      {!loading && !error && data?.items.length === 0 && (
        <div className="qt-empty">
          <Icon name="survey" size={32} />
          <h2>Тестувань не знайдено</h2>
          <p>
            {search || status
              ? "Змініть пошук або фільтр."
              : "Призначте респонденту методику, щоб розпочати обстеження."}
          </p>
        </div>
      )}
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
                        {a.status === "scored"
                          ? "Результат"
                          : a.status === "cancelled"
                            ? "Переглянути"
                            : a.status === "in_progress"
                              ? "Продовжити"
                              : "Розпочати"}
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
              className="btn ghost small"
              disabled={page === 1 || loading}
              onClick={() => setPage((p) => p - 1)}
            >
              ← Попередня
            </button>
            <button
              className="btn ghost small"
              disabled={page * 10 >= data.total || loading}
              onClick={() => setPage((p) => p + 1)}
            >
              Наступна →
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function QuestionnairesPage({
  currentUser,
  respondentId,
  initialTab,
  autoNew,
}) {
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
  const [tab] = useState(initialTab === "catalog" ? "catalog" : "attempts"),
    [refresh, setRefresh] = useState(0),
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
  const [manualEnabled, setManualEnabled] = useState(false);
  const [editionNotice, setEditionNotice] = useState(null);
  const [statusError, setStatusError] = useState("");
  const isAdmin = currentUser.role === "admin",
    selected = catalog.find((v) => v.id === versionId);
  useEffect(() => {
    if (!isAdmin || tab !== "catalog") return;
    let active = true;
    api.authoringOptions().then(
      (settings) => {
        if (active) setManualEnabled(settings.enabled);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [isAdmin, tab]);
  useEffect(() => {
    let active = true;
    Promise.all([api.catalog(), testing.listMethodics()])
      .then(([c, m]) => {
        if (active) {
          setCatalog(c);
          setMethodics(m);
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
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
  async function assign(e) {
    e.preventDefault();
    if (busy) return;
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
      if (workspaceEnabled && selected) markRecent(selected.methodic_id);
      navigate(`/questionnaires/${a.id}`, { replace: !!(autoNew && origin), state: origin ? originState : undefined });
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  async function changeStatus() {
    setBusy(true);
    setStatusError("");
    try {
      await api.versionStatus(
        confirm.id,
        confirm.status === "published" ? "retired" : "published",
        confirm.checksum,
      );
      if (confirm.status !== "published") {
        setEditionNotice(confirm.id);
        setEditor(null);
      }
      setConfirm(null);
      setRefresh((x) => x + 1);
      setSuccess(
        confirm.status === "published"
          ? "Редакцію архівовано."
          : "Редакцію активовано.",
      );
    } catch (e) {
      setStatusError(e.message);
    } finally {
      setBusy(false);
    }
  }
  function confirmVersion(v) {
    setStatusError("");
    setConfirm(v);
  }
  async function downloadDefinition(v) {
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
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function importFile(e) {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      if (file.size > 3_000_000)
        throw new Error("Розмір JSON повинен бути меншим за 3 МБ");
      const definition = JSON.parse(await file.text());
      const methodic = methodics.find((m) => m.id === definition?.methodic_id);
      if (!methodic || methodic.manual_test_restriction)
        throw new Error(
          methodic?.manual_test_restriction ||
            "Оберіть активну методику каталогу.",
        );
      setEditor({ manual: true, definition: manualDefinition(definition) });
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function duplicate(v) {
    setBusy(true);
    setError("");
    try {
      if (v.authoring && v.status === "draft") {
        const draft = await api.manualDraft(v.id);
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
      setError(e.message);
    } finally {
      setBusy(false);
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
              <label className="btn ghost">
                Імпорт JSON
                <input
                  className="qt-sr-only"
                  type="file"
                  accept=".json,application/json"
                  disabled={busy}
                  onChange={importFile}
                />
              </label>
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
          onClick={() => {
            changeTab("attempts");
            setSearch("");
          }}
        >
          Призначення
        </button>
        <button
          className={`tab ${tab === "catalog" ? "active" : ""}`}
          onClick={() => {
            changeTab("catalog");
            setSearch("");
          }}
        >
          {workspaceEnabled ? "Каталог методик" : "Опитувальники"}
        </button>
      </div>
      {error && !assigning && (
        <p role="alert" className="ef-error">
          {error}
        </p>
      )}
      {success && (
        <p role="status" className="qt-success">
          {success}
        </p>
      )}
      {tab === "attempts" && (
        <>
          <AttemptList respondentId={respondentId} refresh={refresh} />
        </>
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
                  {v.status === "published" && (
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
          title="Призначити тестування"
          busy={busy}
          onClose={closeAssignment}
        >
          <form className="drawer-body" onSubmit={assign}>
            {error && (
              <p role="alert" className="ef-error">
                {error}
              </p>
            )}
            {workspaceEnabled && (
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
              <select
                className="select"
                required
                value={versionId}
                onChange={(e) => {
                  setVersionId(e.target.value);
                  setGroup("");
                  setRequestId(crypto.randomUUID());
                }}
              >
                <option value="">Оберіть методику</option>
                {catalog
                  .filter((v) => v.status === "published")
                  .map((v) => (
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
                <select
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
            {!catalog.some((v) => v.status === "published") && (
              <p className="hint">Немає активних редакцій для призначення.</p>
            )}
            <div className="drawer-footer">
              <div />
              <div className="actions">
                <button
                  className="btn ghost"
                  type="button"
                  disabled={busy}
                  onClick={closeAssignment}
                >
                  Скасувати
                </button>
                <button
                  className="btn primary"
                  disabled={busy || !person || !versionId}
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
    try {
      await supervised.launch(id, visitCalendarOrigin(location.state, data?.care_visit_id));
    } catch (e) {
      setError(e.message);
      setBusy(false);
      setLaunchConfirm(false);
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
      className={`page qt-page qt-result-page ${workspaceEnabled ? "workspace-result" : ""}`}
    >
      <UnsavedNavigationGuard when={dirty} />
      <button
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
                <span>Завершено {date(data.submitted_at)}</span>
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
                    <textarea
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
                        : data.reviewed_at
                          ? `Збережено ${date(data.reviewed_at)} · ${data.reviewed_by_name || "Психолог"}`
                          : "Висновок ще не внесено"}
                    </p>
                    <button
                      className="btn primary"
                      disabled={busy || !conclusion.trim() || !dirty}
                    >
                      {busy ? "Збереження…" : "Зберегти оцінку"}
                    </button>
                  </div>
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
                    Відповідальний:{" "}
                    {data.reviewed_by_name || data.assigned_by_name}.{" "}
                    {data.reviewed_at ? date(data.reviewed_at) : ""}
                  </p>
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
          {["assigned", "in_progress"].includes(data.status) && (
            <>
              <section className="qt-launch-panel">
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
                    Передайте пристрій респонденту. Повернення до кабінету
                    потребуватиме вашого пароля.
                  </p>
                  <button
                    className="btn primary"
                    disabled={busy}
                    onClick={() => setLaunchConfirm(true)}
                  >
                    <Icon name="play" size={17} />
                    Передати екран респонденту
                  </button>
                </div>
              </section>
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
          message={`${data.respondent_name}. Буде відкрита лише ця методика. Для повернення до кабінету введіть пароль психолога.`}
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
