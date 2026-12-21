import { useEffect, useRef, useState } from "react";
import { workflow } from "../api/index.js";
import { Stimulus } from "./QuestionInput.jsx";
import AdaptiveDrawer from "./AdaptiveDrawer.jsx";

export default function MethodicPreview({ version, onClose }) {
  const topRef = useRef(null);
  const [data, setData] = useState(null),
    [page, setPage] = useState(1),
    [error, setError] = useState(""),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    workflow
      .preview(version.id, { page, page_size: 20 })
      .then((d) => {
        if (active) {
          setData(d);
          setError("");
          let node = topRef.current;
          const drawer = node?.closest(".drawer, .oscar-ready-drawer");
          while (node && drawer?.contains(node)) {
            node.scrollTop = 0;
            node = node.parentElement;
          }
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [version.id, page, retry]);
  return (
    <AdaptiveDrawer title="Перегляд методики" guideTopic="catalog" onClose={onClose}>
      <div ref={topRef} className="drawer-body methodic-preview">
        <span className="workspace-eyebrow">Ознайомлення психолога</span>
        <h2>{version.title}</h2>
        <p className="hint">
          {version.total} запитань. Перегляд не створює призначення чи
          результат.
        </p>
        {error ? (
          <p role="alert" className="ef-error">
            {error}{" "}
            <button className="text-btn" onClick={() => setRetry((n) => n + 1)}>
              Повторити
            </button>
          </p>
        ) : !data || data.page !== page ? (
          <p role="status">Завантаження…</p>
        ) : (
          <>
            <details className="workspace-instruction" open={page === 1}>
              <summary>Інструкція</summary>
              <p className="preserve-lines">{data.instructions}</p>
            </details>
            {data.items.map((q, i) => (
              <section className="preview-question" key={q.id}>
                <h3>
                  {(page - 1) * 20 + i + 1}. {q.text}
                </h3>
                <Stimulus question={q} />
                <ul>
                  {q.options.map((o) => (
                    <li key={o.value}>{o.label}</li>
                  ))}
                </ul>
              </section>
            ))}
            <div className="qt-pagination">
              <span>
                {(page - 1) * 20 + 1}–{Math.min(page * 20, data.total)} із{" "}
                {data.total}
              </span>
              <div>
                <button
                  className="btn ghost small"
                  disabled={page === 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Попередні
                </button>
                <button
                  className="btn ghost small"
                  disabled={page * 20 >= data.total}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Наступні
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </AdaptiveDrawer>
  );
}
