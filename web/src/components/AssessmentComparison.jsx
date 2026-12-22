import { lazy, Suspense, useState } from "react";
import { useUiFeatures } from "../lib/ui-features.js";
import {
  compareAttempts,
  comparisonNumber,
} from "../lib/assessment-comparison.js";
const Chart = lazy(() => import("./ProfileComparisonChart.jsx"));
const date = (value) =>
  new Date(value).toLocaleString("uk-UA", { timeZone: "Europe/Kyiv" });
const validity = {
  indeterminate: "Потрібна методична перевірка",
  invalid: "Є ознаки недостовірності",
  valid: "Оцінено за правилами методики",
  not_evaluated: "Достовірність не оцінено",
};
export default function AssessmentComparison({ attempts, unit, onOpen }) {
  const { features } = useUiFeatures();
  const [firstId, setFirstId] = useState(
      attempts.at(-2)?.id || attempts[0]?.id,
    ),
    [secondId, setSecondId] = useState(attempts.at(-1)?.id);
  if (attempts.length < 2)
    return (
      <div className="workspace-empty">
        <h3>Потрібно два завершених тестування</h3>
        <p>
          Порівняння з’явиться для однакової редакції методики та таблиці норм.
        </p>
      </div>
    );
  const first = attempts.find((a) => a.id === firstId) || attempts.at(-2),
    second = attempts.find((a) => a.id === secondId) || attempts.at(-1);
  const same = first.id === second.id,
    rows = same ? [] : compareAttempts(first, second, unit);
  return (
    <section className="assessment-comparison">
      <div className="comparison-pickers">
        {[
          ["Перше тестування", first, setFirstId],
          ["Друге тестування", second, setSecondId],
        ].map(([label, attempt, set]) => (
          <div key={label}>
            <label className="field">
              <span className="field-label">{label}</span>
              <select
                className="select"
                value={attempt.id}
                onChange={(e) => set(e.target.value)}
              >
                {attempts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {date(a.submitted_at)}
                  </option>
                ))}
              </select>
            </label>
            <small className="workspace-warning">
              {validity[attempt.validity] || "Не оцінено"}
            </small>
            <button className="text-btn" onClick={() => onOpen(attempt)}>
              Відкрити результат →
            </button>
          </div>
        ))}
      </div>
      {same ? (
        <p className="qt-notice" role="status">
          Оберіть два різні тестування.
        </p>
      ) : (
        <>
          <p className="hint">
            Показано {unit === "t" ? "T-бали" : "сирі бали"}. Різниця = друге
            значення − перше. Порівнюйте одну й ту саму шкалу між датами.
          </p>
          {features.charts && (
            <div className="comparison-chart-scroll qt-no-print">
              <Suspense fallback={<div className="comparison-chart chart-loading" role="status">Завантаження профілів…</div>}>
                <Chart
                  rows={rows}
                  firstLabel={date(first.submitted_at)}
                  secondLabel={date(second.submitted_at)}
                />
              </Suspense>
            </div>
          )}
          <div className="qt-table-wrap">
            <table className="tbl">
              <caption className="sr-only">
                Порівняння всіх шкал двох тестувань
              </caption>
              <thead>
                <tr>
                  <th>Шкала</th>
                  <th>{date(first.submitted_at)}</th>
                  <th>{date(second.submitted_at)}</th>
                  <th>Різниця</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <th scope="row">{r.label}</th>
                    <td>
                      {comparisonNumber(r.before)}
                      {r.beforeIssue && (
                        <small className="sub">{r.beforeIssue}</small>
                      )}
                    </td>
                    <td>
                      {comparisonNumber(r.after)}
                      {r.afterIssue && (
                        <small className="sub">{r.afterIssue}</small>
                      )}
                    </td>
                    <td>
                      {r.delta === null
                        ? "—"
                        : `${r.delta > 0 ? "+" : ""}${comparisonNumber(r.delta)}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
