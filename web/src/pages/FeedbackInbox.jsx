import StableResults from "../components/StableResults.jsx";
import { useEffect, useState } from "react";
import { productFeedbackApi } from "../api/index.js";
import { feedbackModules } from "../lib/product-feedback.js";
import Icon from "../components/Icon.jsx";

const dateFormat = new Intl.DateTimeFormat("uk-UA", {
  dateStyle: "medium",
  timeStyle: "short",
});

export default function FeedbackInbox() {
  const [query, setQuery] = useState({ before: null });
  const [result, setResult] = useState(null);
  const [history, setHistory] = useState([]);

  useEffect(() => {
    const controller = new AbortController();
    productFeedbackApi.inbox(query.before, controller.signal)
      .then((page) => {
        if (!controller.signal.aborted) setResult({ query, page });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setResult({ query, error });
      });
    return () => controller.abort();
  }, [query]);

  const current = result?.query === query ? result : null;
  const page = current?.page;
  function nextPage() {
    setHistory([...history, query.before]);
    setQuery({ before: page.next_cursor });
  }

  function prevPage() {
    setHistory(history.slice(0, -1));
    setQuery({ before: history.at(-1) });
  }

  return (
    <div className="process-day feedback-inbox">
      <header className="process-page-head">
        <h1>Вхідні Oscar</h1>
      </header>
      <StableResults label="Відгуки" keepRows={result?.page?.items.length} pending={!current}>
      {!current && <p role="status">Завантажуємо відгуки…</p>}
      {current?.error && (
        <>
          <p role="alert">{current.error.status === 403
            ? "Вхідні Oscar доступні призначеному отримувачу."
            : "Не вдалося завантажити відгуки."}</p>
          <button data-results-nav type="button" className="btn ghost" onClick={() => setQuery({ before: query.before })}>
            Спробувати ще раз
          </button>
        </>
      )}
      {page && (
        <>
          {page.items.length ? (
            <ul className="feedback-inbox-list">
              {page.items.map((item) => (
                <li key={item.id} className="care-card">
                  <div className="feedback-inbox-meta">
                    <strong>{feedbackModules[item.module] || "Без розділу"}</strong>
                    <time className="hint" dateTime={item.created_at}>
                      {dateFormat.format(new Date(item.created_at))}
                    </time>
                  </div>
                  <p>{item.message}</p>
                </li>
              ))}
            </ul>
          ) : (
            <div className="feedback-inbox-empty">
              <Icon name="message" size={21} />
              <p>Відгуків поки немає.</p>
            </div>
          )}
        </>
      )}
      {(history.length > 0 || page?.next_cursor) && (
        <nav className="quick-actions" aria-label="Сторінки відгуків">
          <button data-results-nav type="button" className="btn ghost" disabled={!current || !history.length} onClick={prevPage}>
            Попередня сторінка
          </button>
          <button data-results-nav type="button" className="btn ghost" disabled={!page?.next_cursor} onClick={nextPage}>
            Наступна сторінка
          </button>
        </nav>
      )}
      </StableResults>
    </div>
  );
}
