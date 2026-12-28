import { useRetryFocus } from "../lib/focus.js";
import { readErrorMessage } from "../lib/request-errors.js";
import FilterLoading from "../components/FilterLoading.jsx";
import StableResults from "../components/StableResults.jsx";
import { useGuidance } from "../help/guidance-context.js";
import { GuideSlot } from "../help/Guidance.jsx";
import { useScrollFloor } from "../hooks/useScrollFloor.js";
import useTrainingUnits from "../hooks/useTrainingUnits.js";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { training } from "../api/index.js";
import { Materials } from "../components/TrainingExtras.jsx";
import DateField from "../components/DateField.jsx";
import TrainingSessionForm from "../components/TrainingSessionForm.jsx";
import TrainingPlanForm from "../components/TrainingPlanForm.jsx";
import Icon from "../components/Icon.jsx";
import { fmtDate } from "../lib/people.js";
import useListView, { useReadKey } from "../hooks/useListView.js";
import { kyivCalendarDay } from "../lib/planning-calendar.js";
import { safeReturn } from "../lib/clinical-workflow.jsx";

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
const emptyJournal = (
  <div className="workspace-empty">
    <h3>У цьому періоді занять немає</h3>
    <p>Нове заняття також з’явиться в календарі планування.</p>
  </div>
);
const emptyPlan = (
  <div className="workspace-empty">
    <h3>Річний план ще не внесено</h3>
    <p>Додайте теми й обсяг із програми підготовки.</p>
  </div>
);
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
export default function TrainingPage({ onOpenEvent, onNewEvent, openCalendarEventId }) {
  const guidance = useGuidance();
  const trainingScope = useId();
  // The annual plan drops the week controls above StableResults. While
  // the tabs are visible, account for the whole page, including the filters.
  const page = useRef(null), tabs = useRef(null);
  useScrollFloor(page, { selector: tabs });
  const navigate = useNavigate(),
    [params, setParams] = useSearchParams(),
    [view, setView] = useListView("ppsp", {
      tab: "journal",
      year: Number(kyivCalendarDay().slice(0, 4)),
      from: "",
      to: "",
      page: 1,
      unit: "",
    });
  const from = view.from || `${view.year}-01-01`,
    to = view.to || `${view.year}-12-31`;
  const today = kyivCalendarDay();
  const weekAnchor =
    view.from || (Number(today.slice(0, 4)) === view.year ? today : from);
  const [loaded, setLoaded] = useState(null),
    [retry, setRetry] = useState(0),
    [editingPlan, setEditingPlan] = useState(null);
  const unitListId = useId();
  const unitOptions = useTrainingUnits(true, retry);
  const [materialPlan, setMaterialPlan] = useState(null);
  const scope = useReadKey(JSON.stringify([
    view.tab,
    view.year,
    from,
    to,
    view.page,
    view.unit,
    retry,
  ]));
  const current = loaded?.scope === scope ? loaded : null;
  const selected = params.get("event");
  const sessionOpen = selected && selected !== openCalendarEventId;
  const drawerTrigger = useRef(null);
  const restoreDrawerFocus = useRetryFocus(!editingPlan && !materialPlan && !sessionOpen && !!current, () => {
    const trigger = drawerTrigger.current;
    drawerTrigger.current = null;
    return trigger?.isConnected ? trigger : tabs.current?.querySelector("[aria-pressed=true]");
  });
  function editPlan(plan, trigger) {
    drawerTrigger.current = trigger;
    setEditingPlan(plan);
  }
  const error = current?.error;
  const sessionData = loaded?.tab === "journal" ? loaded.data : null;
  const planData = loaded?.tab === "plans" ? loaded.data : null;
  const sessions = current && sessionData;
  const plans = current && planData;
  const report = view.tab === "report" ? current?.data : null;
  const { state } = useLocation();
  const returnReport = state?.fromReport && safeReturn(state.returnTo, null);
  const trainingReturn = returnReport || safeReturn(state?.trainingReturn, null);
  function closeSession() {
    if (trainingReturn) {
      navigate(trainingReturn, { state: state.trainingTask
        ? { ...state.returnState, reopenTask: state.trainingTask }
        : state.returnState });
      return;
    }
    if (drawerTrigger.current) restoreDrawerFocus();
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete("event");
        next.delete("plan");
        return next;
      },
      { replace: true, state },
    );
  }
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
      .then((data) => {
        if (active) setLoaded({ scope, tab: view.tab, data });
      })
      .catch((e) => {
        if (active) setLoaded({ scope, error: readErrorMessage(e) });
      });
    return () => {
      active = false;
    };
  }, [view.tab, view.year, from, to, view.page, view.unit, retry, scope]);
  const refresh = useCallback(() => {
    setRetry((n) => n + 1);
  }, []);
  useEffect(() => {
    window.__trainingReload = refresh;
    return () => {
      if (window.__trainingReload === refresh) delete window.__trainingReload;
    };
  }, [refresh]);
  const switchTab = (tab) => {
    if (tab === view.tab && view.page === 1 && !error) return;
    const acrossYears =
      tab === "report" &&
      (from.slice(0, 4) !== String(view.year) ||
        to.slice(0, 4) !== String(view.year));
    setView({ tab, page: 1, ...(acrossYears ? { from: "", to: "" } : {}) });
  };
  function openSchedule() {
    const query = new URLSearchParams({ activity: "ppsp" });
    if (view.unit && view.tab === "journal") query.set("unit", view.unit);
    navigate("/planning?" + query, {
      state: {
        trainingSearch: params.toString(),
        planningView: { cursor: weekAnchor, period: { from, to }, activeStatuses: [] },
      },
    });
  }
  return (
    <div ref={page} className="page training-page" id={trainingScope}>
      <div className="workspace-page-heading">
        <div>
          <span className="workspace-eyebrow">Планування та проведення</span>
          <h1>Професійно-психологічна підготовка</h1>
          <p>Заняття, участь і виконання річного плану</p>
        </div>
        <div className="catalog-actions">
          <GuideSlot ambient goals="training" targetScope={trainingScope}
            target={guidance?.run?.confirmed["event.complete"] ? "training.report"
              : guidance?.run?.confirmed["training.save"] || guidance?.run?.confirmed["event.plan"] ? "training.journal"
              : view.tab === "report" ? "training.journal" : "training.add"}
            action={guidance?.run?.confirmed["event.complete"] ? "Заняття завершено. Звірте статус у журналі й підсумок у «Звіт»."
              : guidance?.run?.confirmed["training.save"] ? "Облік збережено. Після заняття скористайтеся «До завершення заняття» → «Виконано». Години перевірте у «Звіт»."
              : guidance?.run?.confirmed["event.plan"] ? "Заняття заплановано. Коли його проведено, відкрийте «Внести облік» у журналі."
              : "У журналі заплануйте заняття, у річному плані додайте тему, у звіті звірте години."} />
          <button
            className="btn ghost"
            tabIndex={0}
            onClick={openSchedule}
          >
            Розклад
          </button>
          <button
            className="btn primary training-add"
            tabIndex={0}
            data-guide="training.add"
            onClick={(e) => view.tab === "plans" ? editPlan({}, e.currentTarget) : onNewEvent(undefined, view.from || (view.year === Number(today.slice(0, 4)) ? today : from), view.tab === "journal" ? view.unit : "")}
          >
            <span aria-hidden={view.tab !== "plans"}><Icon name="plus" size={17} />Додати тему</span>
            <span aria-hidden={view.tab === "plans"}><Icon name="plus" size={17} />Запланувати заняття</span>
          </button>
        </div>
      </div>
      <div className="workspace-section-head">
        <div ref={tabs} className="workspace-segments">
          {[
            ["journal", "Журнал занять"],
            ["plans", "Річний план"],
            ["report", "Звіт"],
          ].map(([id, label]) => (
            <button
              key={id}
              tabIndex={0}
              className={view.tab === id ? "active" : ""}
              data-guide={"training." + id}
              aria-pressed={view.tab === id}
              onClick={() => switchTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <section className="training-filters" aria-label="Фільтри підготовки">
        <div className="training-filter-fields">
          <label className="field training-filter-year">
            <span className="field-label">Рік</span>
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
                  if (n !== view.year) setView({ year: n, from: "", to: "", page: 1 });
                } else e.target.value = String(view.year);
              }}
            />
          </label>
          {view.tab !== "plans" && (
            <>
              <label className="field">
                <span className="field-label">Початок періоду</span>
                <DateField aria-label="Початок періоду"
                  key={`from-${view.year}`}
                  value={from}
                  onChange={(value) => {
                    setView({ from: value, page: 1 });
                  }}
                />
              </label>
              <label className="field">
                <span className="field-label">Кінець періоду</span>
                <DateField aria-label="Кінець періоду"
                  key={`to-${view.year}`}
                  value={to}
                  onChange={(value) => {
                    setView({ to: value, page: 1 });
                  }}
                />
              </label>
            </>
          )}
          {view.tab === "journal" && (
            <label className="field training-filter-unit">
              <span className="field-label">Підрозділ</span>
              {unitOptions ? (
                <select className="select" aria-label="Підрозділ" value={view.unit}
                  onChange={(e) => setView({ unit: e.target.value, page: 1 })}>
                  <option value="">Усі підрозділи</option>
                  {view.unit && !unitOptions.includes(view.unit) && <option>{view.unit}</option>}
                  {unitOptions.map((unit) => <option key={unit}>{unit}</option>)}
                </select>
              ) : (
                <input className="input" type="search" placeholder="Назва підрозділу"
                  maxLength={200} key={view.unit} defaultValue={view.unit}
                  onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                  onBlur={(e) => setView({ unit: e.target.value.trim(), page: 1 })} />
              )}
            </label>
          )}
        </div>
        {view.tab === "journal" && (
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
        )}
        <datalist id={unitListId}>
          {unitOptions?.map((unit) => <option key={unit} value={unit} />)}
        </datalist>
      </section>
      <StableResults label="Записи ППсП" holdScroll scope={view.tab}
        keepRows={!error && (view.tab === "journal" ? sessionData?.items.length : view.tab === "plans" && planData?.length)} pending={!error && !(sessions || plans || report)}>
      {error && (
        <p role="alert" className="ef-error">
          {error}{" "}
          <button data-results-nav className="text-btn" onClick={refresh}>
            Повторити
          </button>
        </p>
      )}
      {!error &&
        view.tab === "journal" &&
        (!sessions ? (
          <FilterLoading empty={sessionData?.items.length === 0 && emptyJournal}>Завантаження занять…</FilterLoading>
        ) : !sessions.items.length ? (
          emptyJournal
        ) : (
          <>
            <div className="qt-table-wrap">
              <table className="tbl training-list">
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
                      <td data-label="Дата й час">
                        {fmtDate(r.date)}
                        <small className="sub">
                          {r.start_time?.slice(0, 5) || ""}
                          {r.end_time ? `–${r.end_time.slice(0, 5)}` : ""}
                        </small>
                      </td>
                      <td data-label="Тема">
                        <button
                          className="table-link"
                          onClick={() => onOpenEvent(r.id)}
                        >
                          {r.title || "Заняття ППсП"}
                        </button>
                      </td>
                      <td data-label="Підрозділ">{r.unit || "Не вказано"}</td>
                      <td data-label="Стан">{statuses[r.status]}</td>
                      <td data-label="Фактичні години">
                        {hours(r.actual_units)}
                        <small className="sub">{unit(r.unit_minutes)}</small>
                      </td>
                      <td data-label="Облік">
                        <button
                          className="btn ghost small"
                          onClick={(e) => {
                            drawerTrigger.current = e.currentTarget;
                            setParams((previous) => {
                              const next = new URLSearchParams(previous);
                              next.set("event", r.id);
                              return next;
                            });
                          }}
                        >
                          {r.recorded || r.status === "cancelled" ? "Переглянути" : "Внести облік"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="qt-pagination">
              <span>Усього занять · {sessions.total}</span>
              <div>
                <button
                  data-results-nav className="btn ghost small"
                  disabled={view.page === 1}
                  onClick={() => {
                    setView({ page: view.page - 1 });
                  }}
                >
                  Попередні
                </button>
                <button
                  data-results-nav className="btn ghost small"
                  disabled={view.page * 20 >= sessions.total}
                  onClick={() => {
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
          {!plans ? (
            <FilterLoading empty={planData?.length === 0 && emptyPlan}>Завантаження плану…</FilterLoading>
          ) : !plans.length ? (
            emptyPlan
          ) : (
            <div className="qt-table-wrap">
              <table className="tbl training-list">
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
                      <td data-label="Підрозділ">{p.unit}</td>
                      <td data-label="Тема">{p.topic}</td>
                      <td data-label="План, навч. год">{hours(p.planned_units)}</td>
                      <td data-label="Одиниця">{unit(p.unit_minutes)}</td>
                      <td data-label="Дії">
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
                              onClick={(e) => {
                                drawerTrigger.current = e.currentTarget;
                                setMaterialPlan(p);
                              }}
                            >
                              Матеріали
                            </button>
                          )}
                          {p.can_edit && (
                            <button
                              className="text-btn"
                              onClick={(e) => editPlan(p, e.currentTarget)}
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
          <FilterLoading>Формування звіту…</FilterLoading>
        ) : (
          <div className="training-report">
            <div className="training-report-intro">
              <strong>
                Проведено занять за обраний період · {report.sessions}
              </strong>
              <p>
                У звіті враховуються виконані заняття. Навчальні години різної
                тривалості наведені окремо.
              </p>
              {report.unrecorded_sessions > 0 && (
                <p className="workspace-warning">
                  Виконані заняття без запису в журналі · {report.unrecorded_sessions}
                </p>
              )}
              {report.missing_hours > 0 && (
                <p className="workspace-warning">
                  Заняття без зазначених фактичних годин · {report.missing_hours}
                </p>
              )}
              {report.unplanned_sessions > 0 && (
                <p className="hint">
                  Проведено занять поза річним планом · {report.unplanned_sessions}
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
      </StableResults>
      {sessionOpen && (
        <TrainingSessionForm
          unitListId={unitListId}
          key={selected}
          eventId={selected}
          onClose={closeSession}
          closeLabel={returnReport ? "До звіту" : trainingReturn ? "Повернутися" : undefined}
          onSaved={refresh}
          onOpenEvent={onOpenEvent}
        />
      )}
      {materialPlan && (
        <Materials plan={materialPlan} onClose={() => {
          restoreDrawerFocus();
          setMaterialPlan(null);
        }} />
      )}
      {editingPlan && (
        <TrainingPlanForm
          unitListId={unitListId}
          year={view.year}
          initial={editingPlan.id ? editingPlan : undefined}
          onClose={() => {
            restoreDrawerFocus();
            setEditingPlan(null);
          }}
          onSaved={(year) => {
            if (year !== view.year) setView({ year, from: "", to: "", page: 1 });
            refresh();
          }}
        />
      )}
    </div>
  );
}
