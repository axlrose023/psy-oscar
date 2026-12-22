import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { workflow } from "../api/index.js";
import Icon from "./Icon.jsx";
import useListView, { useLastAvailablePage } from "../hooks/useListView.js";
import { attemptWorkPath, isActiveAttempt } from "../lib/test-labels.js";

const views = [
  ["pending", "Очікують висновку"],
  ["in_progress", "Продовжити"],
  ["assigned", "Призначені"],
  ["reviewed", "Оцінені"],
];
export default function WorkQueue({ respondentId, compact = false }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [filters, setFilters] = useListView("queue", { view: "pending", page: 1 });
  const { page } = filters;
  const view = views.some(([id]) => id === filters.view) ? filters.view : "pending";
  const [data, setData] = useState(null),
    [error, setError] = useState(""),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    workflow
      .queue({
        view,
        page,
        page_size: compact ? 5 : 10,
        respondent_id: respondentId,
      })
      .then((d) => {
        if (active) {
          setData(d);
          setError("");
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [view, page, respondentId, compact, retry]);
  const current = data?.page === page && data?.items;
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
              if (view !== id) setData(null);
              setFilters({ view: id, page: 1 });
            }}
          >
            {label}
            {data && <span>{data.counts[id]}</span>}
          </button>
        ))}
      </div>
      {error ? (
        <p className="ef-error" role="alert">
          {error}{" "}
          <button className="text-btn" onClick={() => setRetry((n) => n + 1)}>
            Повторити
          </button>
        </p>
      ) : !data ? (
        <p className="hint" role="status">
          Завантаження черги…
        </p>
      ) : !current?.length ? (
        <p className="workspace-empty">
          {views.every(([id]) => data.counts[id] === 0) ? "Зараз у черзі немає тестувань."
            : view === "pending"
            ? "Немає тестувань, що очікують висновку."
            : "Тестувань у цьому розділі поки немає."}
        </p>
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
              className="btn ghost small"
              disabled={page === 1}
              onClick={() => {
                setData(null);
                setFilters({ page: page - 1 });
              }}
            >
              Попередні
            </button>
            <button
              className="btn ghost small"
              disabled={page * (compact ? 5 : 10) >= data.total}
              onClick={() => {
                setData(null);
                setFilters({ page: page + 1 });
              }}
            >
              Наступні
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
