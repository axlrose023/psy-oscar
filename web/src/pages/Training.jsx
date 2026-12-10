import { useCallback, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { training } from "../api/index.js";
import { Materials } from "../components/TrainingExtras.jsx";
import DateField from "../components/DateField.jsx";
import TrainingSessionForm from "../components/TrainingSessionForm.jsx";
import TrainingPlanForm from "../components/TrainingPlanForm.jsx";
import Icon from "../components/Icon.jsx";
import { fmtDate } from "../lib/people.js";
import useListView from "../hooks/useListView.js";

const statuses = {
  draft: "Чернетка",
  planned: "Заплановано",
  completed: "Виконано",
  postponed: "Перенесено",
  overdue: "Прострочено",
  cancelled: "Скасовано",
};
const hours = (value) =>
  value === null || value === undefined
    ? "—"
    : new Intl.NumberFormat("uk-UA", { maximumFractionDigits: 2 }).format(
        Number(value),
      );
const unit = (minutes) =>
  minutes ? `${minutes} хв / навч. год` : "Навч. години";
function weekAt(day, offset = 0) {
  const monday = new Date(day + "T12:00:00Z");
  monday.setUTCDate(
    monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7) + offset * 7,
  );
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);
  return {
    from: monday.toISOString().slice(0, 10),
    to: sunday.toISOString().slice(0, 10),
    year: monday.getUTCFullYear(),
    page: 1,
  };
}
export default function TrainingPage({ onOpenEvent, onNewEvent }) {
  const navigate = useNavigate(),
    [params, setParams] = useSearchParams(),
    [view, setView] = useListView("ppsp", {
      tab: "journal",
      year: new Date().getFullYear(),
      from: "",
      to: "",
      page: 1,
      unit: "",
    });
  const from = view.from || `${view.year}-01-01`,
    to = view.to || `${view.year}-12-31`;
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Kyiv",
  }).format(new Date());
  const weekAnchor =
    view.from || (Number(today.slice(0, 4)) === view.year ? today : from);
  const [sessionData, setSessions] = useState(null),
    [planData, setPlans] = useState(null),
    [reportData, setReport] = useState(null),
    [error, setError] = useState(""),
    [retry, setRetry] = useState(0),
    [editingPlan, setEditingPlan] = useState(null);
  const [materialPlan, setMaterialPlan] = useState(null);
  const [loaded, setLoaded] = useState({});
  const scope = JSON.stringify([
    view.tab,
    view.year,
    from,
    to,
    view.page,
    view.unit,
  ]);
  const sessions = loaded.journal === scope ? sessionData : null;
  const plans = loaded.plans === scope ? planData : null;
  const report = loaded.report === scope ? reportData : null;
  const selected = params.get("event");
  useEffect(() => {
    let active = true;
    const job =
      view.tab === "plans"
        ? training.plans(view.year)
        : view.tab === "report"
          ? training.report(view.year, { date_from: from, date_to: to })
          : training.sessions({
              date_from: from,
              date_to: to,
              page: view.page,
              page_size: 20,
              ...(view.unit ? { unit: view.unit } : {}),
            });
    job
      .then((d) => {
        if (active) {
          setError("");
          setLoaded((previous) => ({ ...previous, [view.tab]: scope }));
          if (view.tab === "plans") setPlans(d);
          else if (view.tab === "report") setReport(d);
          else setSessions(d);
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [view.tab, view.year, from, to, view.page, view.unit, retry, scope]);
  const refresh = useCallback(() => {
    setSessions(null);
    setReport(null);
    setPlans(null);
    setRetry((n) => n + 1);
  }, []);
  useEffect(() => {
    window.__trainingReload = refresh;
    return () => {
      if (window.__trainingReload === refresh) delete window.__trainingReload;
    };
  }, [refresh]);
  const switchTab = (tab) => {
    const acrossYears =
      tab === "report" &&
      (from.slice(0, 4) !== String(view.year) ||
        to.slice(0, 4) !== String(view.year));
    setView({ tab, page: 1, ...(acrossYears ? { from: "", to: "" } : {}) });
    setError("");
  };
  return (
    <div className="page training-page">
      <div className="workspace-page-heading">
        <div>
          <span className="workspace-eyebrow">Планування та проведення</span>
          <h1>Професійно-психологічна підготовка</h1>
          <p>Заняття, участь і виконання річного плану</p>
        </div>
        <div className="catalog-actions">
          <button
            className="btn ghost"
            onClick={() => navigate("/planning?activity=ppsp")}
          >
            Розклад
          </button>
          <button
            className="btn primary"
            onClick={() => onNewEvent(undefined, view.from)}
          >
            <Icon name="plus" size={17} />
            Запланувати заняття
          </button>
        </div>
      </div>
      <div className="workspace-section-head">
        <div className="workspace-segments">
          {[
            ["journal", "Журнал занять"],
            ["plans", "Річний план"],
            ["report", "Звіт"],
          ].map(([id, label]) => (
            <button
              key={id}
              className={view.tab === id ? "active" : ""}
              aria-pressed={view.tab === id}
              onClick={() => switchTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <label className="training-year">
          <span>Рік</span>
          <input
            className="input"
            type="number"
            min="2000"
            max="2200"
            key={view.year}
            defaultValue={view.year}
            required
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                e.currentTarget.blur();
              }
            }}
            onBlur={(e) => {
              const n = Number(e.target.value);
              if (n >= 2000 && n <= 2200 && Number.isInteger(n)) {
                setView({ year: n, from: "", to: "", page: 1 });
                setSessions(null);
                setPlans(null);
                setReport(null);
              } else e.target.value = String(view.year);
            }}
          />
        </label>
      </div>
      {view.tab !== "plans" && (
        <div className="training-period">
          <label className="field">
            <span className="field-label">Початок періоду</span>
            <DateField
              key={`from-${view.year}`}
              value={from}
              onChange={(value) => {
                setView({ from: value, page: 1 });
                setSessions(null);
                setReport(null);
              }}
            />
          </label>
          <label className="field">
            <span className="field-label">Кінець періоду</span>
            <DateField
              key={`to-${view.year}`}
              value={to}
              onChange={(value) => {
                setView({ to: value, page: 1 });
                setSessions(null);
                setReport(null);
              }}
            />
          </label>
        </div>
      )}
      {view.tab === "journal" && (
        <div className="training-week">
          <div className="catalog-actions" aria-label="Вибір тижня">
            <button
              className="btn ghost small"
              onClick={() => setView(weekAt(weekAnchor, -1))}
            >
              Попередній тиждень
            </button>
            <button
              className="btn ghost small"
              onClick={() =>
                setView(
                  weekAt(
                    new Intl.DateTimeFormat("sv-SE", {
                      timeZone: "Europe/Kyiv",
                    }).format(new Date()),
                  ),
                )
              }
            >
              Цей тиждень
            </button>
            <button
              className="btn ghost small"
              onClick={() => setView(weekAt(weekAnchor, 1))}
            >
              Наступний тиждень
            </button>
          </div>
          <label className="field">
            Підрозділ
            <input
              type="search"
              className="input"
              placeholder="Точна назва підрозділу"
              maxLength={200}
              key={view.unit}
              defaultValue={view.unit}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              onBlur={(e) => setView({ unit: e.target.value.trim(), page: 1 })}
            />
          </label>
        </div>
      )}
      {error && (
        <p role="alert" className="ef-error">
          {error}{" "}
          <button className="text-btn" onClick={refresh}>
            Повторити
          </button>
        </p>
      )}
      {!error &&
        view.tab === "journal" &&
        (!sessions ? (
          <p role="status">Завантаження занять…</p>
        ) : !sessions.items.length ? (
          <div className="workspace-empty">
            <h3>У цьому періоді занять немає</h3>
            <p>Нове заняття також з’явиться в календарі планування.</p>
          </div>
        ) : (
          <>
            <div className="qt-table-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Дата й час</th>
                    <th>Тема</th>
                    <th>Підрозділ</th>
                    <th>Стан</th>
                    <th>Фактичні години</th>
                    <th>Облік</th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.items.map((r) => (
                    <tr key={r.id}>
                      <td>
                        {fmtDate(r.date)}
                        <small className="sub">
                          {r.start_time?.slice(0, 5) || ""}
                          {r.end_time ? `–${r.end_time.slice(0, 5)}` : ""}
                        </small>
                      </td>
                      <td>
                        <button
                          className="table-link"
                          onClick={() => onOpenEvent(r.id)}
                        >
                          {r.title || "Заняття ППсП"}
                        </button>
                      </td>
                      <td>{r.unit || "Не вказано"}</td>
                      <td>{statuses[r.status]}</td>
                      <td>
                        {hours(r.actual_units)}
                        <small className="sub">{unit(r.unit_minutes)}</small>
                      </td>
                      <td>
                        <button
                          className="btn ghost small"
                          onClick={() =>
                            setParams((previous) => {
                              const next = new URLSearchParams(previous);
                              next.set("event", r.id);
                              return next;
                            })
                          }
                        >
                          {r.recorded ? "Переглянути" : "Внести облік"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="qt-pagination">
              <span>{sessions.total} занять</span>
              <div>
                <button
                  className="btn ghost small"
                  disabled={view.page === 1}
                  onClick={() => {
                    setSessions(null);
                    setView({ page: view.page - 1 });
                  }}
                >
                  Попередні
                </button>
                <button
                  className="btn ghost small"
                  disabled={view.page * 20 >= sessions.total}
                  onClick={() => {
                    setSessions(null);
                    setView({ page: view.page + 1 });
                  }}
                >
                  Наступні
                </button>
              </div>
            </div>
          </>
        ))}
      {!error && view.tab === "plans" && (
        <>
          <div className="workspace-section-head">
            <p className="hint">
              Обсяг за програмою підготовки для підрозділу та теми.
            </p>
            <button
              className="btn primary small"
              onClick={() => setEditingPlan({})}
            >
              <Icon name="plus" size={15} />
              Додати тему
            </button>
          </div>
          {!plans ? (
            <p role="status">Завантаження плану…</p>
          ) : !plans.length ? (
            <div className="workspace-empty">
              <h3>Річний план ще не внесено</h3>
              <p>Додайте теми й обсяг із програми підготовки.</p>
            </div>
          ) : (
            <div className="qt-table-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Підрозділ</th>
                    <th>Тема</th>
                    <th>План, навч. год</th>
                    <th>Одиниця</th>
                    <th>Дія</th>
                  </tr>
                </thead>
                <tbody>
                  {plans.map((p) => (
                    <tr key={p.id}>
                      <td>{p.unit}</td>
                      <td>{p.topic}</td>
                      <td>{hours(p.planned_units)}</td>
                      <td>{unit(p.unit_minutes)}</td>
                      <td>
                        <div className="catalog-actions">
                          <button
                            className="text-btn"
                            disabled={p.can_schedule === false}
                            onClick={() =>
                              onNewEvent(
                                p,
                                view.from?.startsWith(String(p.year))
                                  ? view.from
                                  : p.year === Number(today.slice(0, 4))
                                    ? today
                                    : p.year + "-01-01",
                              )
                            }
                          >
                            Запланувати заняття
                          </button>
                          {p.can_read_materials && (
                            <button
                              className="text-btn"
                              onClick={() => setMaterialPlan(p)}
                            >
                              Матеріали
                            </button>
                          )}
                          {p.can_edit && (
                            <button
                              className="text-btn"
                              onClick={() => setEditingPlan(p)}
                            >
                              Редагувати
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {!error &&
        view.tab === "report" &&
        (!report ? (
          <p role="status">Формування звіту…</p>
        ) : (
          <div className="training-report">
            <div className="training-report-intro">
              <strong>
                {report.sessions} проведених занять за обраний період
              </strong>
              <p>
                У звіті враховуються виконані заняття. Навчальні години різної
                тривалості наведені окремо.
              </p>
              {report.unrecorded_sessions > 0 && (
                <p className="workspace-warning">
                  Для {report.unrecorded_sessions} виконаних занять облік ще не
                  внесено.
                </p>
              )}
              {report.missing_hours > 0 && (
                <p className="workspace-warning">
                  Для {report.missing_hours} занять фактичні години ще не
                  внесено.
                </p>
              )}
              {report.unplanned_sessions > 0 && (
                <p className="hint">
                  {report.unplanned_sessions} занять проведено без прив’язки до
                  річного плану.
                </p>
              )}
            </div>
            <section className="workspace-panel">
              <h2>Річний план і факт · {view.year}</h2>
              {!report.plans.length ? (
                <p className="hint">Планових тем ще немає.</p>
              ) : (
                <div className="qt-table-wrap">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Підрозділ / тема</th>
                        <th>Одиниця</th>
                        <th>План</th>
                        <th>Проведено</th>
                        <th>Залишок</th>
                        <th>Понад план</th>
                        <th>Осіб</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.plans.map((p) => (
                        <tr key={p.id}>
                          <td>
                            {p.unit}
                            <small className="sub">{p.topic}</small>
                            {p.limited && (
                              <small className="workspace-warning">
                                Показано лише доступні вам заняття
                              </small>
                            )}
                            {p.missing_hours > 0 && (
                              <small className="workspace-warning">
                                Фактичні години заповнено не повністю
                              </small>
                            )}
                          </td>
                          <td>{unit(p.unit_minutes)}</td>
                          <td>{hours(p.planned)}</td>
                          <td>{hours(p.actual)}</td>
                          <td>{hours(p.remaining)}</td>
                          <td>{hours(p.excess)}</td>
                          <td>{p.people}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
            <section className="workspace-panel">
              <h2>Навантаження керівників за період</h2>
              {!report.instructors.length ? (
                <p className="hint">Проведених занять з обліком немає.</p>
              ) : (
                <div className="qt-table-wrap">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Керівник</th>
                        <th>Одиниця</th>
                        <th>Занять</th>
                        <th>Годин</th>
                        <th>Унікальних осіб</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.instructors.map((r, i) => (
                        <tr key={i}>
                          <td>{r.name}</td>
                          <td>{unit(r.unit_minutes)}</td>
                          <td>{r.sessions}</td>
                          <td>
                            {hours(r.hours)}
                            {r.missing_hours > 0 && (
                              <small className="workspace-warning">
                                Є незаповнені години
                              </small>
                            )}
                          </td>
                          <td>{r.people}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
            <section className="workspace-panel">
              <h2>Теми за підрозділами за період</h2>
              {!report.period_topics?.length ? (
                <p className="hint">Немає занять з обліком.</p>
              ) : (
                <div className="qt-table-wrap">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Підрозділ</th>
                        <th>Тема</th>
                        <th>Занять</th>
                        <th>Унікальних осіб</th>
                        <th>Години</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.period_topics.map((v, i) => (
                        <tr key={i}>
                          <td>{v.unit}</td>
                          <td>{v.name}</td>
                          <td>{v.sessions}</td>
                          <td>{v.people}</td>
                          <td>
                            {hours(v.hours)} · {unit(v.unit_minutes)}
                            {v.missing_hours > 0 && " · неповні дані"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
            <section className="workspace-panel">
              <h2>Використання навчальних баз · {view.year}</h2>
              {!report.locations?.length ? (
                <p className="hint">Немає занять із зазначеним місцем.</p>
              ) : (
                <div className="qt-table-wrap">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Місце проведення</th>
                        <th>Занять</th>
                        <th>Унікальних осіб на базі за рік</th>
                        <th>Навчальні години</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.locations.map((v, i) => (
                        <tr key={i}>
                          <td>{v.name}</td>
                          <td>{v.sessions}</td>
                          <td>{v.annual_people}</td>
                          <td>
                            {hours(v.hours)} · {unit(v.unit_minutes)}
                            {v.missing_hours > 0 && " · неповні дані"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
            <section className="workspace-panel">
              <h2>Відгуки за період</h2>
              {!report.feedback?.length ? (
                <p className="hint">Немає відповідей.</p>
              ) : (
                <div className="qt-table-wrap">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Що оцінено</th>
                        <th>Бланк</th>
                        <th>Кількість оцінок</th>
                        <th>Середнє</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.feedback.map((v, i) => (
                        <tr key={i}>
                          <td>
                            {v.aspect === "topic" ? "Тема" : "Керівник"} ·{" "}
                            {v.name}
                          </td>
                          <td>{v.source}</td>
                          <td>{v.count}</td>
                          <td>
                            {v.mean == null ? "Немає відповіді" : hours(v.mean)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
            <section className="workspace-panel">
              <h2>Індивідуальний облік за рік</h2>
              {!report.individuals.length ? (
                <p className="hint">Поіменну участь ще не внесено.</p>
              ) : (
                <div className="qt-table-wrap">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Респондент</th>
                        <th>Тема / підрозділ</th>
                        <th>Одиниця</th>
                        <th>План</th>
                        <th>Зараховано</th>
                        <th>Залишок</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.individuals.map((r, i) => (
                        <tr key={i}>
                          <td>{r.name}</td>
                          <td>
                            {r.topic}
                            <small className="sub">{r.unit}</small>
                          </td>
                          <td>{unit(r.unit_minutes)}</td>
                          <td>{hours(r.planned)}</td>
                          <td>
                            {hours(r.credited)}
                            {r.missing && (
                              <small className="workspace-warning">
                                Є участь без зарахованих годин
                              </small>
                            )}
                          </td>
                          <td>
                            {hours(r.remaining)}
                            {r.limited && (
                              <small className="workspace-warning">
                                Часткові дані
                              </small>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        ))}
      {selected && (
        <TrainingSessionForm
          key={selected}
          eventId={selected}
          onClose={() =>
            setParams(
              (previous) => {
                const next = new URLSearchParams(previous);
                next.delete("event");
                next.delete("plan");
                return next;
              },
              { replace: true },
            )
          }
          onSaved={refresh}
          onOpenEvent={(id) => {
            setParams(
              (previous) => {
                const next = new URLSearchParams(previous);
                next.delete("event");
                next.delete("plan");
                return next;
              },
              { replace: true },
            );
            onOpenEvent(id);
          }}
        />
      )}
      {materialPlan && (
        <Materials plan={materialPlan} onClose={() => setMaterialPlan(null)} />
      )}
      {editingPlan && (
        <TrainingPlanForm
          year={view.year}
          initial={editingPlan.id ? editingPlan : undefined}
          onClose={() => setEditingPlan(null)}
          onSaved={refresh}
        />
      )}
    </div>
  );
}
