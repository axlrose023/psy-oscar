import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { workflow } from "../api/index.js";
import { reviewLabels, specialistStatus } from "../lib/test-labels.js";

export default function ResultOverview({ data }) {
  const [assessment, setAssessment] = useState(null),
    [error, setError] = useState(""),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    workflow
      .attemptAssessment(data.id)
      .then((d) => {
        if (active) {
          setAssessment(d);
          setError("");
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [data.id, retry]);
  const validity = data.report?.validity || data.calculation?.validity;
  const reviewState = specialistStatus(data);
  return (
    <section
      className="result-overview qt-no-print"
      aria-label="Коротко про результат"
    >
      <dl>
        <div>
          <dt>Відповіді</dt>
          <dd>
            {data.answered} / {data.total}
          </dd>
        </div>
        <div>
          <dt>Таблиця норм</dt>
          <dd>{data.norm_group_label || "Без нормативного перетворення"}</dd>
        </div>
        <div>
          <dt>Методичні обмеження</dt>
          <dd>
            {validity === "indeterminate"
              ? "Потрібна перевірка"
              : validity === "invalid"
                ? "Є ознаки недостовірності"
                : "Див. правила та шкали нижче"}
          </dd>
        </div>
        <div>
          <dt>Оцінка психолога</dt>
          <dd className={reviewState === "conclusion_recorded" ? "" : "workspace-warning"}>
            {reviewLabels[reviewState]}
          </dd>
        </div>
      </dl>
      {assessment && (
        <Link
          className="workspace-assessment-link"
          to={`/assessments/${assessment.id}`}
        >
          Обстеження «{assessment.name}»{" "}
          <span>
            {assessment.completed} із {assessment.total} методик завершено →
          </span>
        </Link>
      )}
      {error && (
        <p className="hint" role="status">
          Не вдалося перевірити зв’язок з обстеженням.{" "}
          <button className="text-btn" onClick={() => setRetry((n) => n + 1)}>
            Повторити
          </button>
        </p>
      )}
    </section>
  );
}
