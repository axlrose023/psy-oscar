import { useEffect, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { workflow } from "../api/index.js";
import { fmtDate } from "../lib/people.js";
import { useDebouncedSearch } from "../hooks/useListView.js";
import Icon from "./Icon.jsx";

const labels = {
  assigned: "Призначено",
  in_progress: "Проходиться",
  completed: "Методики завершено",
  interrupted: "Перервано",
  cancelled: "Скасовано",
};
export default function DossierOverview({
  respondentId,
  data,
  setTab,
  onOpenResult,
  onOpenInterview,
  onOpenCertificate,
  onOpenProtocol,
}) {
  const navigate = useNavigate(), location = useLocation(),
    [sets, setSets] = useState(null),
    [offset, setOffset] = useState(location.state?.assessmentOffset || 0),
    [search, setSearch] = useState(location.state?.assessmentSearch || ""),
    [retry, setRetry] = useState(0);
  const term = useDebouncedSearch(search.trim());
  useEffect(() => {
    let active = true;
    workflow
      .personAssessments(respondentId, { offset, limit: 6, search: term })
      .then((d) => {
        if (active) {
          if (!d.length && offset) setOffset(0);
          else setSets({ respondentId, offset, term, rows: d });
        }
      })
      .catch((e) => {
        if (active) setSets({ respondentId, offset, term, error: e.message });
      });
    return () => {
      active = false;
    };
  }, [respondentId, offset, retry, term]);
  const current = sets?.respondentId === respondentId && sets.offset === offset && sets.term === term && term === search.trim() ? sets : null;
  const error = current?.error;
  const entries = [
    ...data.test_results.map((r) => ({
      id: `r-${r.id}`,
      date: r.test_date,
      sortAt: r.created_at || "",
      label:
        r.methodic?.short_name || r.methodic?.name || "Результат тестування",
      type: "Тестування",
      open: () => onOpenResult(r.id),
    })),
    ...data.interviews.map((r) => ({
      id: `i-${r.id}`,
      date: r.interview_date,
      sortAt: r.created_at || "",
      label: "Бесіда",
      type: r.conclusion ? "Висновок внесено" : "Висновок ще не внесено",
      open: () => onOpenInterview(r.id),
    })),
    ...data.certificates.map((r) => ({
      id: `c-${r.id}`,
      date: r.certificate_date,
      sortAt: r.created_at || "",
      label: "Довідка ППВ",
      type: "Документ",
      open: () => onOpenCertificate(r.id),
    })),
    ...data.protocols.map((r) => ({
      id: `p-${r.id}`,
      date: r.protocol_date,
      sortAt: r.created_at || "",
      label: "Протокол ППВ",
      type: "Матеріали обстеження",
      open: () => onOpenProtocol(r.id),
    })),
  ]
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        b.sortAt.localeCompare(a.sortAt) ||
        b.id.localeCompare(a.id),
    )
    .slice(0, 20);
  return (
    <>
      {(error || sets?.rows?.length > 0 || search || offset > 0 || sets?.term) && (
        <section className="dossier-assessments">
          <div className="workspace-section-head">
            <h3>Обстеження</h3>
            <button className="text-btn" onClick={() => setTab("attempts")}>
              Усі тестування
            </button>
          </div>
          {(search || sets?.term || offset || sets?.rows?.length > 5) ? (
            <label className="field">
              <span className="field-label">Пошук обстеження за назвою</span>
              <input className="input" type="search" value={search} maxLength={200}
                onChange={(e) => { setSearch(e.target.value); setOffset(0); }} />
            </label>
          ) : null}
          {current?.rows?.length === 0 && search && <p className="hint">За цією назвою обстежень немає.</p>}
          {error ? (
            <p role="alert" className="ef-error">
              {error}{" "}
              <button
                className="text-btn"
                onClick={() => setRetry((n) => n + 1)}
              >
                Повторити
              </button>
            </p>
          ) : (
            current?.rows?.slice(0, 5).map((a) => (
              <button
                className="dossier-assessment-row"
                key={a.id}
                onClick={() =>
                  navigate(`/assessments/${a.id}`, {
                    state: {
                      returnTo: location.pathname === `/respondents/${respondentId}`
                        ? location.pathname + location.search
                        : `/respondents/${respondentId}?section=legacy-overview`,
                      returnState: { ...location.state, assessmentOffset: offset, assessmentSearch: search },
                    },
                  })
                }
              >
                <span className="workspace-row-icon">
                  <Icon name="book" />
                </span>
                <span>
                  <strong>{a.name}</strong>
                  <small>
                    {fmtDate(a.created_at?.slice(0, 10))} · {labels[a.status]}
                  </small>
                </span>
                <span className="workspace-count">
                  {a.completed} / {a.total}
                </span>
                <Icon name="chevron" size={16} />
              </button>
            ))
          )}
          {!current && <p role="status">Завантаження обстежень…</p>}
          {(offset > 0 || current?.rows?.length > 5) && (
            <div className="catalog-actions">
              <button className="btn ghost small" disabled={!offset} onClick={() => setOffset(offset - 5)}>Новіші</button>
              <span className="hint">Сторінка {offset / 5 + 1}</span>
              <button className="btn ghost small" disabled={!(current?.rows?.length > 5)} onClick={() => setOffset(offset + 5)}>Попередні обстеження</button>
            </div>
          )}
        </section>
      )}
      <section className="dossier-timeline">
        <div className="workspace-section-head">
          <h3>Останні події</h3>
          <span className="hint">Тести, бесіди та документи</span>
        </div>
        {!entries.length ? (
          <p className="workspace-empty">
            Історія з’явиться після першого обстеження.
          </p>
        ) : (
          <ol>
            {entries.map((entry) => (
              <li key={entry.id}>
                <time>{fmtDate(entry.date)}</time>
                <button onClick={entry.open}>
                  <strong>{entry.label}</strong>
                  <small>{entry.type}</small>
                  <Icon name="chevron" size={15} />
                </button>
              </li>
            ))}
          </ol>
        )}
      </section>
    </>
  );
}
