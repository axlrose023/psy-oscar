import { useLayoutEffect, useRef } from "react";
import { focusElsewhere, useOpenedRow } from "../lib/focus.js";
import { useLocation, useNavigate } from "react-router-dom";
import Icon from "./Icon.jsx";
import StableResults from "./StableResults.jsx";
import useWorkQueue, { views } from "../hooks/useWorkQueue.js";
import { attemptWorkPath, isActiveAttempt } from "../lib/test-labels.js";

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

export default function WorkQueue(props) {
  const queue = useWorkQueue(props);
  return <TestingQueue queue={queue} />;
}

export function TestingQueue({ queue }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { respondentId, compact, page, view, setFilters, data, counts, error, pending, previous, retry } = queue;
  const [opened, remember] = useOpenedRow();
  const returning = useRef(opened || location.state?.focusAttempt);
  const list = useRef(null);
  useLayoutEffect(() => {
    if (pending) return;
    const id = returning.current;
    returning.current = null;
    if (!id || !list.current || focusElsewhere(list.current)) return;
    const index = data.items.findIndex((item) => item.id === id);
    list.current.children[index]?.focus({ preventScroll: true });
  }, [data, pending]);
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
            <span aria-hidden={pending || undefined}>{counts?.[id] ?? "—"}</span>
          </button>
        ))}
      </div>
      <StableResults label="Черга тестувань" holdScroll scope={respondentId} previewItems={previous?.data?.items} summary={data ? `Усього · ${data.total}` : ""} pending={pending} className="queue-results">
      {error ? (
        <p className="ef-error" role="alert">
          {error}{" "}
          <button data-results-nav className="text-btn" onClick={retry}>
            Повторити
          </button>
        </p>
      ) : !data ? null : !data.items.length ? (
        <EmptyQueue counts={data.counts} view={view} />
      ) : (
        <div className="workspace-queue-list" ref={list}>
          {data.items.map((a) => (
            <button
              key={a.id}
              className="workspace-queue-row"
              onClick={() => {
                remember(a.id);
                navigate(
                  attemptWorkPath(a) + (view === "pending" ? "?section=conclusion" : ""),
                  {
                    state: {
                      returnTo: location.pathname + location.search,
                      returnState: { ...location.state, focusAttempt: a.id },
                    },
                  },
                );
              }}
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
