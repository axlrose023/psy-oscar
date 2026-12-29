import { editionLabel, reviewLabels, validityLabels } from "../lib/test-labels.js";
import { fmtDate, fmtKyivDateTime } from "../lib/people.js";
import { GuideSlot } from "../help/Guidance.jsx";
import { useGuidance } from "../help/guidance-context.js";
import { useEffect, useState, lazy, Suspense } from "react";
import { useUiFeatures } from "../lib/ui-features.js";
import { useClinicalWorkflow } from "../lib/clinical-workflow.jsx";
import AssessmentComparison from "./AssessmentComparison.jsx";
const InteractiveDynamicsChart = lazy(
  () => import("./InteractiveDynamicsChart.jsx"),
);
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { questionnaires } from "../api/index.js";
const key = (a) => `${a.version_id}/${a.norm_group || ""}`;
export default function DossierDynamics({ respondentId, onOpen }) {
  const guidance = useGuidance();
  const { enabled: workspaceEnabled } = useClinicalWorkflow();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const fullPage =
    workspaceEnabled && location.pathname === `/respondents/${respondentId}`;
  const [localView, setLocalView] = useState("history");
  const view = fullPage
    ? params.get("compare") === "1"
      ? "comparison"
      : "history"
    : localView;
  function setView(value) {
    setLocalView(value);
    if (fullPage)
      setParams(
        (old) => {
          const next = new URLSearchParams(old);
          if (value === "comparison") next.set("compare", "1");
          else next.delete("compare");
          return next;
        },
        { replace: true, preventScrollReset: true, state: location.state },
      );
  }
  const { features } = useUiFeatures();
  const [comparisonId, setComparisonId] = useState("");
  const navigate = useNavigate();
  const [data, setData] = useState(null),
    [error, setError] = useState(null),
    [selected, setSelected] = useState(""),
    [scaleId, setScaleId] = useState(""),
    [unit, setUnit] = useState("raw");
  useEffect(() => {
    let active = true;
    questionnaires
      .dynamics(respondentId)
      .then((d) => {
        if (active) setData({ ...d, respondentId });
      })
      .catch((e) => {
        if (active) setError({ respondentId, message: e.message });
      });
    return () => {
      active = false;
    };
  }, [respondentId]);
  if (error?.respondentId === respondentId)
    return (
      <p className="ef-error" role="alert">
        {error.message}
      </p>
    );
  if (!data || data.respondentId !== respondentId)
    return (
      <p className="hint" role="status">
        Завантаження динаміки…
      </p>
    );
  if (!data.items.length)
    return (
      <div className="qt-empty">
        <h2>Динаміка з’явиться після тестування</h2>
        <p>
          Тут порівнюються завершені проходження однієї редакції з однаковою
          таблицею норм.
        </p>
      </div>
    );
  const groups = [...new Map(data.items.map((a) => [key(a), a])).values()];
  const group = groups.find((a) => key(a) === selected) || groups[0];
  const attempts = data.items.filter((a) => key(a) === key(group)).toReversed();
  const scale = group.scales.find((s) => s.id === scaleId) || group.scales[0];
  const comparison =
    features.charts &&
    group.scales.find((s) => s.id === comparisonId && s.id !== scale.id);
  const points = attempts.map((a) => ({
    attempt: a,
    value: a.scales.find((s) => s.id === scale.id)?.[unit] ?? null,
    comparisonValue: comparison
      ? (a.scales.find((s) => s.id === comparison.id)?.[unit] ?? null)
      : null,
  }));
  const numeric = points.filter((p) => p.value !== null).map((p) => p.value);
  const min = Math.min(0, ...numeric),
    max = Math.max(unit === "t" ? 120 : 1, ...numeric),
    span = max - min || 1;
  const x = (i) =>
      points.length === 1 ? 340 : 55 + (i * 570) / (points.length - 1),
    y = (value) => 205 - ((value - min) / span) * 170;
  function open(a) {
    onOpen?.();
    navigate(
      `/questionnaires/${a.id}`,
      workspaceEnabled
        ? { state: { returnTo: location.pathname + location.search } }
        : undefined,
    );
  }
  return (
    <>
      <h2>Динаміка результатів</h2>
      {workspaceEnabled && (
        <div className="workspace-segments">
          <button
            className={view === "history" ? "active" : ""}
            aria-pressed={view === "history"}
            onClick={() => setView("history")}
          >
            Динаміка
          </button>
          <button
            className={view === "comparison" ? "active" : ""}
            aria-pressed={view === "comparison"}
            onClick={() => setView("comparison")}
          >
            Порівняти два тестування
          </button>
        </div>
      )}
      <p className="hint">
        Порівняння в межах однієї редакції та таблиці норм. Позначки
        достовірності зберігаються; відсутній показник не замінюється нулем.
      </p>
      <div className="qt-toolbar">
        <GuideSlot ambient goals="test" enabled={!guidance?.run} detailsTopic="results" number={null}
          target="dynamics.method" action={view === "comparison" ? "Оберіть методику й два завершені тестування для порівняння."
            : "Оберіть методику, редакцію та шкалу, щоб переглянути зміни результатів."} />
        <label className="field">
          <span className="field-label">Методика, редакція та норми</span>
          <select
            data-guide="dynamics.method"
            className="select"
            value={key(group)}
            onChange={(e) => {
              setSelected(e.target.value);
              setScaleId("");
              setUnit("raw");
              setComparisonId("");
            }}
          >
            {groups.map((a) => (
              <option key={key(a)} value={key(a)}>
                {a.title} · {editionLabel(a.version)} · {a.norm_group_label || "Без норм"}
              </option>
            ))}
          </select>
        </label>
        {(!workspaceEnabled || view === "history") && (
          <label className="field">
            <span className="field-label">Шкала</span>
            <select
              className="select"
              value={scale.id}
              onChange={(e) => setScaleId(e.target.value)}
            >
              {group.scales.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="field">
          <span className="field-label">Одиниці</span>
          <select
            className="select"
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
          >
            <option value="raw">Сирий бал</option>
            <option value="t">T-бал</option>
          </select>
        </label>
        {features.charts && (!workspaceEnabled || view === "history") && (
          <label className="field">
            <span className="field-label">Додаткова шкала</span>
            <select
              className="select"
              value={comparison?.id || ""}
              onChange={(e) => setComparisonId(e.target.value)}
            >
              <option value="">Без порівняння</option>
              {group.scales
                .filter((s) => s.id !== scale.id)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
            </select>
          </label>
        )}
      </div>
      {workspaceEnabled && view === "comparison" ? (
        <AssessmentComparison
          key={key(group)}
          attempts={attempts}
          unit={unit}
          onOpen={open}
        />
      ) : (
        <>
          {features.charts && (
            <Suspense fallback={<div className="ready-dynamics-chart dynamics-chart-loading" role="status">Завантаження графіка…</div>}>
              <InteractiveDynamicsChart
                points={points}
                scaleLabel={scale.label}
                comparisonLabel={comparison?.label}
                unit={unit}
              />
            </Suspense>
          )}
          <div
            className={`dynamics-chart ${features.charts ? "ready-chart-print-only" : ""}`}
          >
            <svg
              viewBox="0 0 680 260"
              role="img"
              aria-label={`Динаміка шкали ${scale.label}. Точні значення та дати наведено в таблиці.`}
            >
              {[0, 1, 2, 3, 4].map((i) => {
                const v = min + (span * i) / 4;
                return (
                  <g key={i}>
                    <line
                      x1="45"
                      x2="645"
                      y1={y(v)}
                      y2={y(v)}
                      stroke="#e2e4d7"
                    />
                    <text
                      x="35"
                      y={y(v) + 4}
                      textAnchor="end"
                      fontSize="10"
                      fill="#81876e"
                    >
                      {Math.round(v * 10) / 10}
                    </text>
                  </g>
                );
              })}
              {points.map((p, i) => (
                <g key={p.attempt.id}>
                  {p.value !== null && (
                    <>
                      {i > 0 && points[i - 1].value !== null && (
                        <line
                          x1={x(i - 1)}
                          x2={x(i)}
                          y1={y(points[i - 1].value)}
                          y2={y(p.value)}
                          stroke="#797e5b"
                          strokeWidth="2"
                        />
                      )}
                      <circle cx={x(i)} cy={y(p.value)} r="5" fill="#df9b38">
                        <title>
                          {fmtDate(p.attempt.test_date)}
                          : {p.value}
                        </title>
                      </circle>
                    </>
                  )}
                  {(points.length < 10 ||
                    i === 0 ||
                    i === points.length - 1) && (
                    <text
                      x={x(i)}
                      y="240"
                      fontSize="10"
                      textAnchor="middle"
                      fill="#81876e"
                    >
                      {fmtDate(p.attempt.test_date)}
                    </text>
                  )}
                </g>
              ))}
            </svg>
          </div>
          <div className="qt-table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Дата обстеження</th>
                  <th>
                    {scale.label} · {unit === "t" ? "T-бал" : "сирий бал"}
                  </th>
                  {comparison && (
                    <th>
                      {comparison.label} ·{" "}
                      {unit === "t" ? "T-бал" : "сирий бал"}
                    </th>
                  )}
                  <th>Достовірність</th>
                  <th>Результат</th>
                </tr>
              </thead>
              <tbody>
                {points.map((p) => (
                  <tr key={p.attempt.id}>
                    <td>
                      {fmtDate(p.attempt.test_date)}
                      <small className="sub">Внесено {fmtKyivDateTime(p.attempt.submitted_at)}</small>
                    </td>
                    <td>{p.value ?? "Недоступний"}</td>
                    {comparison && (
                      <td>{p.comparisonValue ?? "Недоступний"}</td>
                    )}
                    <td>
                      {validityLabels[p.attempt.validity] || validityLabels.not_evaluated}
                      {[...(p.attempt.validity_flags || []), ...(p.attempt.warnings || []),
                        reviewLabels[p.attempt.specialist_status]].filter(Boolean).map((warning) => (
                        <small className="sub" key={warning}>{warning}</small>
                      ))}
                    </td>
                    <td>
                      <button
                        className="table-link"
                        onClick={() => open(p.attempt)}
                      >
                        Відкрити
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="hint">
            Останні {data.limit} завершених проходжень. Ручні записи без
            однакової редакції та норм до графіка не включено.
          </p>
        </>
      )}
    </>
  );
}
