import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { workflow } from "../api/index.js";
import { fmtDate } from "../lib/people.js";
import Icon from "./Icon.jsx";

const labels = {
  assigned: "Призначено",
  in_progress: "Проходиться",
  completed: "Методики завершено",
  interrupted: "Перервано",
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
  const navigate = useNavigate(),
    [sets, setSets] = useState(null),
    [error, setError] = useState(""),
    [showAll, setShowAll] = useState(false),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    workflow
      .personAssessments(respondentId)
      .then((d) => {
        if (active) {
          setSets(d);
          setError("");
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [respondentId, retry]);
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
      {(error || sets?.length > 0) && (
        <section className="dossier-assessments">
          <div className="workspace-section-head">
            <h3>Обстеження</h3>
            <button className="text-btn" onClick={() => setTab("attempts")}>
              Усі тестування
            </button>
          </div>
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
            sets.slice(0, showAll ? sets.length : 5).map((a) => (
              <button
                className="dossier-assessment-row"
                key={a.id}
                onClick={() =>
                  navigate(`/assessments/${a.id}`, {
                    state: { returnTo: `/respondents/${respondentId}` },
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
          {!error && sets?.length > 5 && (
            <button className="text-btn" onClick={() => setShowAll((v) => !v)}>
              {showAll
                ? "Згорнути"
                : `Попередні обстеження (${sets.length - 5})`}
            </button>
          )}
          {sets?.length === 100 && showAll && (
            <p className="hint">
              Показано 100 останніх обстежень. Окремі результати доступні у
              вкладці «Тестування».
            </p>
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
        {[
          data.test_results,
          data.interviews,
          data.certificates,
          data.protocols,
        ].some((items) => items.length >= 500) && (
          <p className="hint">
            Для повнішої історії відкрийте відповідний журнал із фільтром
            респондента. У досьє завантажено до 500 записів кожного виду.
          </p>
        )}
      </section>
    </>
  );
}
