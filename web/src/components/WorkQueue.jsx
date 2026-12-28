import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { workflow } from "../api/index.js";
import Icon from "./Icon.jsx";
import { readErrorMessage } from "../lib/request-errors.js";
import FilterLoading from "./FilterLoading.jsx";
import StableResults from "./StableResults.jsx";
import useListView, { useLastAvailablePage, useReadKey } from "../hooks/useListView.js";
import { attemptWorkPath, isActiveAttempt } from "../lib/test-labels.js";

const views = [
  ["pending", "Очікують висновку"],
  ["in_progress", "Продовжити"],
  ["assigned", "Призначені"],
  ["reviewed", "Оцінені"],
];
function EmptyQueue({ counts, view }) {
  return (
    <p className="workspace-empty">
      {views.every(([id]) => counts[id] === 0) ? "Зараз у черзі немає тестувань."
        : view === "pending"
          ? "Немає тестувань, що очікують висновку."
          : "Тестувань у цьому розділі поки немає."}
    </p>
  );
}

export default function WorkQueue({ respondentId, compact = false }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [filters, setFilters] = useListView("queue", { view: "pending", page: 1 });
  const { page } = filters;
  const view = views.some(([id]) => id === filters.view) ? filters.view : "pending";
  const [response, setResponse] = useState(null), [retry, setRetry] = useState(0);
  const requestKey = useReadKey(JSON.stringify([view, page, respondentId, compact, retry]));
  const current = response?.key === requestKey ? response : null;
  const data = current?.data;
  const counts = response?.respondentId === respondentId ? response?.data?.counts : null;
  const error = current?.error;
  useEffect(() => {
    const controller = new AbortController();
    workflow
      .queue({
        view,
        page,
        page_size: compact ? 5 : 10,
        respondent_id: respondentId,
      }, controller.signal)
      .then((d) => {
        if (!controller.signal.aborted) setResponse({ key: requestKey, respondentId, view, data: d });
      })
      .catch((e) => {
        if (!controller.signal.aborted) setResponse({ key: requestKey, respondentId, error: readErrorMessage(e) });
      });
    return () => controller.abort();
  }, [view, page, respondentId, compact, requestKey]);
  useLastAvailablePage(page, data?.total, compact ? 5 : 10, setFilters);
  return (
    <section className="workspace-queue" aria-label="Робоча черга психолога">
      <div className="workspace-section-head">
        <div>
          <span className="workspace-eyebrow">Тестування</span>
          <h2>Потребує вашої уваги</h2>
        </div>
        <button
          className="text-btn"
          onClick={() =>
            navigate(
              `/questionnaires${respondentId ? `?respondent=${respondentId}` : ""}`,
            )
          }
        >
          Усі тестування <Icon name="chevron" size={15} />
        </button>
      </div>
      <div className="workspace-segments" aria-label="Стан роботи">
        {views.map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={view === id}
            className={view === id ? "active" : ""}
            onClick={() => {
              if (view === id && page === 1) return;
              setFilters({ view: id, page: 1 });
            }}
          >
            {label}
            <span aria-hidden={!current || undefined}>{counts?.[id] ?? "—"}</span>
          </button>
        ))}
      </div>
      <StableResults label="Черга тестувань" holdScroll reserve={compact} scope={respondentId} keepRows={response?.data?.items.length} pending={!current} className="queue-results">
      {error ? (
        <p className="ef-error" role="alert">
          {error}{" "}
          <button data-results-nav className="text-btn" onClick={() => setRetry((n) => n + 1)}>
            Повторити
          </button>
        </p>
      ) : !data ? (
        <FilterLoading empty={counts && response.data.total === 0 && <EmptyQueue counts={counts} view={response.view} />}>
          Завантаження черги…
        </FilterLoading>
      ) : !data.items.length ? (
        <EmptyQueue counts={data.counts} view={view} />
      ) : (
        <div className="workspace-queue-list">
          {data.items.map((a) => (
            <button
              key={a.id}
              className="workspace-queue-row"
              onClick={() =>
                navigate(
                  attemptWorkPath(a) + (view === "pending" ? "?section=conclusion" : ""),
                  {
                    state: {
                      returnTo: location.pathname + location.search,
                      returnState: location.state,
                    },
                  },
                )
              }
            >
              <span className="workspace-row-icon">
                <Icon name={view === "pending" ? "edit" : "survey"} />
              </span>
              <span>
                <strong>{a.respondent_name}</strong>
                <small>{a.title}</small>
                {a.assessment && <small>У наборі · {a.assessment.name}</small>}
              </span>
              <span className="workspace-row-meta">
                <small>
                  {new Date(a.submitted_at || a.created_at).toLocaleDateString(
                    "uk-UA",
                  )}
                </small>
                <span>
                  {view === "pending"
                    ? "Внести висновок"
                    : view === "reviewed"
                      ? "Відкрити результат"
                      : a.assessment && isActiveAttempt(a)
                        ? "Відкрити набір"
                        : `${a.answered} / ${a.total}`}
                </span>
              </span>
              <Icon name="chevron" size={16} />
            </button>
          ))}
        </div>
      )}
      {data?.total > (compact ? 5 : 10) && (
        <div className="qt-pagination">
          <span>{data.total} тестувань</span>
          <div>
            <button
              data-results-nav className="btn ghost small"
              disabled={page === 1}
              onClick={() => {
                setFilters({ page: page - 1 });
              }}
            >
              Попередні
            </button>
            <button
              data-results-nav className="btn ghost small"
              disabled={page * (compact ? 5 : 10) >= data.total}
              onClick={() => {
                setFilters({ page: page + 1 });
              }}
            >
              Наступні
            </button>
          </div>
        </div>
      )}
      </StableResults>
    </section>
  );
}
