import { useState } from "react";
import { questionnaires } from "../api/index.js";
import { enteredNumber } from "../lib/questionnaire-authoring.js";

const pageSize = 20;

export default function QuestionnaireSourceCheck({
  id,
  checksum,
  questions,
  scales,
  conclusions,
  checked,
  onChecked,
  onIssues,
  busy,
  setChecking,
}) {
  const [page, setPage] = useState(0);
  const [answers, setAnswers] = useState({});
  const [expected, setExpected] = useState({});
  const [rules, setRules] = useState([]);
  const [reference, setReference] = useState("");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const pages = Math.ceil(questions.length / pageSize);

  async function check() {
    setError("");
    setResult(null);
    onIssues([]);
    const missing = questions.findIndex((q) => !answers[q.id]);
    if (missing >= 0) {
      setPage(Math.floor(missing / pageSize));
      setError(`Оберіть контрольну відповідь на запитання ${missing + 1}.`);
      return;
    }
    const expectedScores = Object.fromEntries(
      scales.map((s) => [s.id, enteredNumber(expected[s.id])]),
    );
    if (
      Object.values(expectedScores).some((value) => !Number.isFinite(value))
    ) {
      setError("Введіть очікуваний бал для кожної шкали.");
      return;
    }
    if (!reference.trim()) {
      setError("Вкажіть джерело контрольного прикладу.");
      return;
    }
    setChecking(true);
    try {
      const evidence = await questionnaires.checkManualDraft(id, {
        expected_checksum: checksum,
        answers,
        expected_scores: expectedScores,
        expected_conclusions: rules,
        reference: reference.trim(),
      });
      setResult(evidence);
      onChecked(evidence);
    } catch (e) {
      onIssues(e.issues || []);
      setError(e.message);
    } finally {
      setChecking(false);
    }
  }

  return (
    <section className="editor-check" aria-labelledby="manual-check-heading">
      <h2 id="manual-check-heading">Контрольний приклад</h2>
      <p className="hint">
        Введіть тестові відповіді й очікувані показники з перевіреного бланка.
        Спроба респондента не створюється.
      </p>
      {checked && (
        <p className="qt-success">Редакцію звірено з контрольним прикладом.</p>
      )}
      <fieldset disabled={busy} className="form-fields-reset">
        {error && (
          <p className="ef-error" role="alert">
            {error}
          </p>
        )}
        <label className="field">
          <span className="field-label">Джерело контрольного прикладу</span>
          <input
            className="input"
            value={reference}
            maxLength={3000}
            onChange={(e) => setReference(e.target.value)}
          />
        </label>
        <div className="editor-check-questions">
          {questions
            .slice(page * pageSize, (page + 1) * pageSize)
            .map((question, i) => (
              <label key={question.id} className="field">
                <span className="field-label">
                  {page * pageSize + i + 1}. {question.text || "Без тексту"}
                </span>
                <select
                  className="select"
                  value={answers[question.id] || ""}
                  onChange={(e) =>
                    setAnswers((previous) => ({
                      ...previous,
                      [question.id]: e.target.value,
                    }))
                  }
                >
                  <option value="">Оберіть відповідь</option>
                  {question.options.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            ))}
        </div>
        {pages > 1 && (
          <nav
            className="editor-check-paging"
            aria-label="Сторінки контрольних відповідей"
          >
            <button
              type="button"
              className="btn ghost small"
              disabled={!page}
              onClick={() => setPage(page - 1)}
            >
              Назад
            </button>
            <span>
              {page + 1} / {pages}
            </span>
            <button
              type="button"
              className="btn ghost small"
              disabled={page + 1 === pages}
              onClick={() => setPage(page + 1)}
            >
              Далі
            </button>
          </nav>
        )}
        <h3>Очікувані бали</h3>
        <div className="editor-two-cols">
          {scales.map((scale) => (
            <label key={scale.id} className="field">
              <span className="field-label">{scale.label || scale.id}</span>
              <input
                className="input"
                inputMode="decimal"
                value={expected[scale.id] ?? ""}
                onChange={(e) =>
                  setExpected((previous) => ({
                    ...previous,
                    [scale.id]: e.target.value,
                  }))
                }
              />
            </label>
          ))}
        </div>
        {conclusions.length > 0 && (
          <fieldset className="form-fields-reset">
            <legend>Очікувані висновки</legend>
            {conclusions.map((rule) => (
              <label className="check-row" key={rule.id}>
                <input
                  type="checkbox"
                  checked={rules.includes(rule.id)}
                  onChange={(e) =>
                    setRules((previous) =>
                      e.target.checked
                        ? [...previous, rule.id]
                        : previous.filter((id) => id !== rule.id),
                    )
                  }
                />
                {rule.title || "Висновок без назви"}
              </label>
            ))}
          </fieldset>
        )}
        <button
          type="button"
          className="btn ghost"
          onClick={check}
          disabled={busy}
        >
          {busy ? "Звіряння…" : "Звірити з еталоном"}
        </button>
      </fieldset>
      {result && (
        <div
          className={result.matched ? "qt-success" : "qt-notice"}
          role="status"
        >
          <strong>
            {result.matched
              ? "Показники й висновки збіглися"
              : "Знайдено розбіжності"}
          </strong>
          <ul>
            {result.scores.map((score) => (
              <li key={score.id}>
                {score.label} · очікувано {score.expected}, отримано{" "}
                {score.actual}
                {!score.matches && " · розбіжність"}
              </li>
            ))}
          </ul>
          {conclusions.length > 0 && (
            <p>
              Отримані висновки ·{" "}
              {result.conclusions.map((rule) => rule.title).join(", ") ||
                "немає"}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
