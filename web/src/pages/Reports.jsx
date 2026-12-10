import { useEffect, useRef, useState } from "react";
import {
  Link,
  useLocation,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { reporting } from "../api/index.js";
import { downloadBase64 } from "../lib/downloads.js";
import { fmtDate } from "../lib/people.js";
import { ACTIVITY_TYPES } from "../data.js";
import Icon from "../components/Icon.jsx";
import DateField from "../components/DateField.jsx";
import "./reports.css";

const sections = {
  events: "Заходи календаря",
  recovery: "Відновлювальні зустрічі",
  visits: "Прийоми",
  tests: "Обстеження",
  interviews: "Бесіди",
  adaptation: "Етапи адаптації",
  documents: "Документи",
  training: "Заняття ППсП",
  screening: "Групові протоколи",
};
const recordDrawers = {
  events: "event",
  recovery: "event",
  tests: "testResult",
  interviews: "interview",
};
const periods = {
  week: "Тиждень",
  month: "Місяць",
  quarter: "Квартал",
  year: "Рік",
};
function range(period) {
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Kyiv",
  }).format(new Date());
  const start = new Date(today + "T12:00:00Z"),
    end = new Date(start);
  if (period === "week") {
    start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
    end.setTime(start.getTime());
    end.setUTCDate(start.getUTCDate() + 6);
  } else {
    const n = period === "year" ? 12 : period === "quarter" ? 3 : 1;
    start.setUTCMonth(Math.floor(start.getUTCMonth() / n) * n, 1);
    end.setUTCMonth(start.getUTCMonth() + n, 0);
  }
  return [start, end].map((d) => d.toISOString().slice(0, 10));
}
function Downloads({ row, onError }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="catalog-actions">
      {["pdf", "docx", "doc"].map((fmt) => (
        <button
          key={fmt}
          className="btn ghost small"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const f = await reporting.download(row.id, fmt);
              downloadBase64(f.data, f.mime, f.filename);
            } catch (e) {
              onError(e.message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {fmt.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
function Issuance({ data, filters, refresh, refreshing }) {
  const [past, setPast] = useState([]),
    [loaded, setLoaded] = useState(false),
    [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [err, setError] = useState(""),
    [previous, setPrevious] = useState(null),
    [key, setKey] = useState(() => crypto.randomUUID()),
    [revision, reload] = useState(0),
    [page, setPage] = useState(0),
    [notice, setNotice] = useState(""),
    [refreshNeeded, setRefreshNeeded] = useState(false);
  const formHeading = useRef(null);
  const copiesHeading = useRef(null);
  const feedback = useRef(null);
  const serialized = JSON.stringify(filters);
  useEffect(() => {
    if (open) formHeading.current?.focus();
    else if (notice) feedback.current?.focus();
  }, [open, notice]);
  useEffect(() => {
    let live = true;
    reporting
      .copies(JSON.parse(serialized), page * 50)
      .then((v) => {
        if (live) {
          setPast(v);
          setLoaded(true);
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [serialized, revision, page]);
  function begin(copy = null) {
    setPrevious(copy);
    setOpen(true);
    setError("");
    setNotice("");
    setRefreshNeeded(false);
    setKey(crypto.randomUUID());
  }
  function closeForm() {
    setOpen(false);
    setError("");
    setRefreshNeeded(false);
    copiesHeading.current?.focus();
  }
  return (
    <section
      className="workspace-panel report-copies"
      aria-labelledby="report-copies"
    >
      <div className="workspace-section-head">
        <h2 id="report-copies" ref={copiesHeading} tabIndex={-1}>
          Зареєстровані примірники
        </h2>
        {data.can_issue && (
          <button
            className="btn primary small"
            disabled={open || refreshing}
            onClick={() => begin()}
          >
            Підготувати примірник
          </button>
        )}
      </div>
      {err && (
        <div className="report-message">
          <p role="alert" className="ef-error">
            {err}
          </p>
          {refreshNeeded ? (
            <button
              type="button"
              className="text-btn"
              onClick={() => {
                setError("");
                setRefreshNeeded(false);
                refresh();
              }}
            >
              Оновити дані звіту
            </button>
          ) : (
            !open && (
              <button
                type="button"
                className="text-btn"
                onClick={() => {
                  setError("");
                  reload((value) => value + 1);
                }}
              >
                Оновити список
              </button>
            )
          )}
        </div>
      )}
      {open && (
        <form
          className="report-issue"
          onSubmit={async (e) => {
            e.preventDefault();
            const fields = new FormData(e.currentTarget);
            setBusy(true);
            setError("");
            try {
              const issued = await reporting.issue(key, {
                filters,
                version: data.version,
                recipient: fields.get("recipient"),
                number: fields.get("number"),
                previous_id: previous?.id || null,
                reason: fields.get("reason") || "",
              });
              setOpen(false);
              setPage(0);
              reload((v) => v + 1);
              setNotice(`Примірник № ${issued.number} зареєстровано`);
            } catch (err) {
              setError(err.message);
              setRefreshNeeded(
                err.status === 409 &&
                  err.message.startsWith("Джерела змінилися"),
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          <h3 ref={formHeading} tabIndex={-1}>
            {previous ? "Нова редакція" : "Перевірка перед видачею"}
          </h3>
          {previous && <p>Попередній примірник № {previous.number}</p>}
          <p>
            {data.title} · {fmtDate(filters.start)} — {fmtDate(filters.end)}
          </p>
          <p>
            {Object.keys(data.counts)
              .map((k) => sections[k])
              .join(", ")}
          </p>
          <fieldset className="report-issue-fields" disabled={busy}>
            <label className="field">
              <span className="field-label">Отримувач</span>
              <input
                className="input"
                required
                name="recipient"
                maxLength={200}
                defaultValue={previous?.recipient || ""}
              />
            </label>
            <label className="field">
              <span className="field-label">Реєстраційний номер</span>
              <input className="input" required name="number" maxLength={100} />
            </label>
            {previous && (
              <label className="field report-issue-reason">
                <span className="field-label">Підстава нової редакції</span>
                <input
                  className="input"
                  name="reason"
                  required
                  maxLength={200}
                />
              </label>
            )}
          </fieldset>
          <div className="catalog-actions">
            <button
              disabled={busy || refreshNeeded || refreshing}
              className="btn primary"
            >
              {busy
                ? "Формування файлів…"
                : refreshing
                  ? "Оновлення даних…"
                  : "Видати примірник"}
            </button>
            <button
              type="button"
              disabled={busy}
              className="btn ghost"
              onClick={closeForm}
            >
              Скасувати
            </button>
          </div>
        </form>
      )}
      {notice && (
        <p
          ref={feedback}
          role="status"
          tabIndex={-1}
          className="report-success"
        >
          {notice}
        </p>
      )}
      {!loaded && !err && (
        <p role="status" className="hint">
          Завантаження примірників…
        </p>
      )}
      {loaded && !past.length && (
        <p className="hint">
          Для цієї області ще немає зареєстрованих примірників.
        </p>
      )}
      {past.slice(0, 50).map((row) => (
        <article className="report-row report-copy-row" key={row.id}>
          <div>
            <strong>№ {row.number}</strong> · {row.recipient}
            <small className="sub">
              Видано {fmtDate(row.issued.slice(0, 10))}
              {row.start &&
                row.end &&
                ` · Період ${fmtDate(row.start)} — ${fmtDate(row.end)}`}
            </small>
            {row.superseded && <small className="sub">Є новіша редакція</small>}
          </div>
          <div className="report-copy-actions">
            <Downloads row={row} onError={setError} />
            {data.can_issue && !open && !row.superseded && (
              <button className="text-btn" onClick={() => begin(row)}>
                Нова редакція
              </button>
            )}
          </div>
        </article>
      ))}
      {(page > 0 || past.length > 50) && (
        <div className="catalog-actions">
          <button
            className="btn ghost small"
            disabled={!page}
            onClick={() => setPage(page - 1)}
          >
            Попередні
          </button>
          <button
            className="btn ghost small"
            disabled={past.length <= 50}
            onClick={() => setPage(page + 1)}
          >
            Наступні
          </button>
        </div>
      )}
    </section>
  );
}
function Results({
  data,
  filters,
  admin,
  refresh,
  refreshing,
  onOpenRecord,
  params,
  patch,
}) {
  const sectionParam = params.get("view");
  const visibleSections = Object.keys(sections).filter((key) =>
    Object.hasOwn(data.counts, key),
  );
  const section = Object.hasOwn(data.counts, sectionParam)
    ? sectionParam
    : visibleSections.find((key) => data.counts[key] > 0) || visibleSections[0];
  const last = Math.max(0, Math.ceil(data.counts[section] / 50) - 1);
  const requestedPage = Number(params.get("page"));
  const page =
    sectionParam === section && Number.isSafeInteger(requestedPage)
      ? Math.max(0, Math.min(last, requestedPage - 1))
      : 0;
  const [detail, setDetail] = useState(null);
  const location = useLocation();
  const version = data.version;
  const serialized = JSON.stringify(filters);
  const detailKey = JSON.stringify([
    section,
    page,
    serialized,
    version,
    data.as_of,
  ]);
  const rowsHeading = useRef(null);
  function showRows(nextSection, nextPage = 0) {
    patch({ view: nextSection, page: nextPage ? nextPage + 1 : null });
    rowsHeading.current?.focus({ preventScroll: true });
    rowsHeading.current?.scrollIntoView({ block: "start" });
  }
  useEffect(() => {
    let live = true;
    if (!section || !page) return;
    reporting
      .preview(JSON.parse(serialized), section, page * 50)
      .then((n) => {
        if (live) {
          if (n.version !== version)
            throw new Error("Дані змінилися. Оновіть звіт.");
          setDetail({ key: detailKey, items: n.rows[section] });
        }
      })
      .catch((e) => {
        if (live) setDetail({ key: detailKey, error: e.message });
      });
    return () => {
      live = false;
    };
  }, [section, page, serialized, version, detailKey]);
  const pageDetail = detail?.key === detailKey ? detail : null;
  const items = page ? pageDetail?.items : data.rows[section];
  const error = page ? pageDetail?.error : "";

  const events = data.event_statuses;
  return (
    <>
      <section
        className="workspace-panel report-overview"
        aria-label="Підсумки звіту"
      >
        <div className="workspace-section-head">
          <div>
            <h2>{data.title}</h2>
            <p>
              {fmtDate(filters.start)} — {fmtDate(filters.end)}
            </p>
          </div>
          {admin && (
            <a
              className="btn ghost small"
              href="#report-copies"
              onClick={(event) => {
                event.preventDefault();
                const target = document.getElementById("report-copies");
                target?.focus({ preventScroll: true });
                target?.scrollIntoView({ block: "start" });
              }}
            >
              Зареєстровані примірники
            </a>
          )}
        </div>
        <div className="report-total">
          <strong>{data.people}</strong>
          <span>Підтверджено осіб за період</span>
        </div>
        <div className="report-metrics">
          {visibleSections.map((k) => (
            <button
              type="button"
              className="report-metric"
              key={k}
              aria-pressed={section === k}
              aria-controls="report-records"
              onClick={() => showRows(k)}
            >
              <span>{sections[k]}</span> <strong>{data.counts[k]}</strong>
            </button>
          ))}
        </div>
        {!section && (
          <p className="hint">За вибраними розділами немає доступних даних.</p>
        )}
        <small className="sub">
          Станом на{" "}
          {new Date(data.as_of).toLocaleString("uk-UA", {
            timeZone: "Europe/Kyiv",
          })}
        </small>
        {(events ||
          data.recovery_attendance ||
          Object.keys(data.training_hours || {}).length > 0 ||
          data.named_screening > 0) && (
          <details className="report-extra">
            <summary>Додаткові показники</summary>
            {Object.values(data.training_hours || {}).map((v) => (
              <p key={v.minutes || "unknown"}>
                ППсП · {v.sum} навч. год ·{" "}
                {v.minutes ? v.minutes + " хв / год" : "тривалість невідома"}
                {v.missing > 0 && " · є незаповнені години"}
              </p>
            ))}
            {data.named_screening > 0 && (
              <p>Іменний скринінг · {data.named_screening} осіб</p>
            )}
            {data.recovery_attendance && (
              <p>
                Відвідувань відновлювальних зустрічей ·{" "}
                {data.recovery_attendance.visits}
                {data.recovery_attendance.unknown > 0 &&
                  ` · Зустрічей без відомої чисельності: ${data.recovery_attendance.unknown}`}
              </p>
            )}
            {data.schedule_counts && (
              <p>
                Виконання плану за період · {data.schedule_counts.completed} із{" "}
                {data.schedule_counts.total}
                {data.schedule_counts.percent !== null &&
                  ` (${data.schedule_counts.percent}%)`}
                . У розрахунку проведені зустрічі та активні заплановані,
                перенесені й прострочені заходи.
              </p>
            )}
            {events && (
              <p className="hint">
                Проведено: {events.completed || 0} · Заплановано:{" "}
                {events.planned || 0} · Перенесено: {events.postponed || 0} ·
                Чернетки: {events.draft || 0} · Прострочено:{" "}
                {events.overdue || 0} · Скасовано: {events.cancelled || 0}
              </p>
            )}
          </details>
        )}
      </section>
      {section && (
        <section
          id="report-records"
          className="workspace-panel report-records"
          aria-labelledby="report-rows-heading"
        >
          <div className="workspace-section-head">
            <h2 id="report-rows-heading" tabIndex={-1} ref={rowsHeading}>
              {sections[section]}
            </h2>
            {data.counts[section] > 0 && (
              <span className="hint">
                {page * 50 + 1}–
                {Math.min((page + 1) * 50, data.counts[section])} з{" "}
                {data.counts[section]}
              </span>
            )}
          </div>
          {error ? (
            <p role="alert">
              {error}{" "}
              <button className="text-btn" onClick={refresh}>
                Оновити звіт
              </button>
            </p>
          ) : !items ? (
            <p role="status">Завантаження…</p>
          ) : items.length ? (
            items.map((r) => (
              <article className="report-row" key={r.id}>
                <time dateTime={r.date}>{fmtDate(r.date)}</time>
                <div>
                  <strong>{r.title}</strong>
                  {r.unit && <small className="sub">{r.unit}</small>}
                  {r.detail && <p>{r.detail}</p>}
                </div>
                <div className="report-row-actions">
                  {section === "screening" && (
                    <small>
                      {r.population
                        ? `Охоплення: ${r.received} / ${r.population} (${Math.round((100 * r.received) / r.population)}%)`
                        : "Охоплення не визначено"}
                    </small>
                  )}
                  {r.url ? (
                    <Link
                      className="report-record-link"
                      to={r.url}
                      state={{
                        fromReport: true,
                        returnTo: location.pathname + location.search,
                      }}
                    >
                      Відкрити запис <Icon name="chevron" size={14} />
                    </Link>
                  ) : (
                    recordDrawers[section] && (
                      <button
                        className="text-btn"
                        type="button"
                        onClick={() =>
                          onOpenRecord(recordDrawers[section], r.id)
                        }
                      >
                        Відкрити запис <Icon name="chevron" size={14} />
                      </button>
                    )
                  )}
                </div>
              </article>
            ))
          ) : (
            <p>За вибраними умовами записів немає.</p>
          )}
          {data.counts[section] > 50 && (
            <div className="catalog-actions report-pagination">
              {[-1, 1].map((step) => (
                <button
                  className="btn ghost small"
                  key={step}
                  disabled={
                    step < 0 ? !page : (page + 1) * 50 >= data.counts[section]
                  }
                  onClick={() => showRows(section, page + step)}
                >
                  {step < 0 ? "Попередні" : "Наступні"}
                </button>
              ))}
            </div>
          )}
        </section>
      )}
      {admin && (
        <Issuance
          data={data}
          filters={filters}
          refresh={refresh}
          refreshing={refreshing}
        />
      )}
    </>
  );
}
export default function Reports({ onOpenRecord }) {
  const { id } = useParams(),
    [params, setParams] = useSearchParams();
  const [optionState, setOptionState] = useState(null);
  const [data, setData] = useState(null);
  const [failure, setFailure] = useState(null);
  const [optionRetry, retryOptions] = useState(0);
  const [retry, again] = useState(0);
  const options = optionState?.value;
  const [defaultStart, defaultEnd] = range("year");
  const scope = id
      ? "person"
      : params.get("scope") || (options?.head ? "centre" : "psychologist"),
    start = params.get("from") ?? defaultStart,
    end = params.get("to") ?? defaultEnd;
  const unit = params.get("unit") || "",
    unknown = params.get("unknown") === "1",
    person = id || null,
    psychologist =
      scope === "psychologist" ? params.get("staff") || null : null;
  const available = Object.keys(sections).filter(
    (k) => !id || k !== "screening",
  );
  const requestedSections = params.get("sections")?.split(",");
  const selection = available.filter(
    (key) => !requestedSections || requestedSections.includes(key),
  );
  const selected = selection.length ? selection : available;
  const dir = params.get("direction") || null;
  const filters = {
    scope,
    start,
    end,
    person,
    psychologist,
    unit: scope === "unit" && !unknown ? unit || null : null,
    unknown_unit: scope === "unit" && unknown,
    direction: dir,
    sections: selected,
  };
  const serialized = JSON.stringify(filters);
  const requestKey = JSON.stringify([serialized, retry]);
  const needsUnit = scope === "unit" && !unknown && !unit.trim();
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const valid =
    datePattern.test(start) &&
    datePattern.test(end) &&
    start <= end &&
    !needsUnit;
  const refresh = () => again((n) => n + 1);
  function patch(values) {
    setParams(
      (previous) => {
        const p = new URLSearchParams(previous);
        if (!Object.hasOwn(values, "view")) p.delete("page");
        for (const [k, v] of Object.entries(values)) {
          if (v !== null && v !== undefined) p.set(k, v);
          else p.delete(k);
        }
        return p;
      },
      { replace: true, preventScrollReset: true },
    );
  }
  useEffect(() => {
    let live = true;
    reporting.options().then(
      (value) => {
        if (live) setOptionState({ value });
      },
      (error) => {
        if (live) setOptionState({ error });
      },
    );
    return () => {
      live = false;
    };
  }, [optionRetry]);
  useEffect(() => {
    let live = true;
    if (!options || !valid) return;
    reporting.preview(JSON.parse(serialized)).then(
      (value) => {
        if (live) setData({ serialized, requestKey, value });
      },
      (error) => {
        if (live) setFailure({ key: requestKey, error });
      },
    );
    return () => {
      live = false;
    };
  }, [serialized, valid, options, requestKey]);
  const error =
    optionState?.error || (failure?.key === requestKey ? failure.error : null);
  const matchingData = valid && data?.serialized === serialized && options;
  const refreshing = !!matchingData && data.requestKey !== requestKey && !error;
  return (
    <div className="page reports-page">
      <header className="report-page-heading">
        {person && (
          <Link className="report-back" to={`/respondents/${id}/report`}>
            <Icon name="arrow" size={16} /> До звіту за тестуванням
          </Link>
        )}
        <h1>{person ? "Зведений звіт респондента" : "Звіти"}</h1>
        {!person && options && !options.head && (
          <p>Підсумки вашої роботи за вибраний період</p>
        )}
      </header>
      {options && (
        <section
          className="workspace-panel report-filters"
          aria-label="Параметри звіту"
        >
          <div className="report-filter-grid">
            {!person && options?.head && (
              <label className="field">
                <span className="field-label">Область</span>
                <select
                  className="select"
                  aria-label="Область"
                  value={scope}
                  onChange={(e) =>
                    patch({
                      scope: e.target.value,
                      unit: null,
                      staff: null,
                      unknown: null,
                      view: null,
                      page: null,
                    })
                  }
                >
                  <option value="psychologist">Психолог</option>
                  <option value="centre">Центр</option>
                  <option value="unit">Підрозділ</option>
                </select>
              </label>
            )}
            {scope === "psychologist" && options?.head && (
              <label className="field">
                <span className="field-label">Психолог</span>
                <select
                  className="select"
                  aria-label="Психолог"
                  value={psychologist || ""}
                  onChange={(e) => patch({ staff: e.target.value })}
                >
                  <option value="">Моя робота</option>
                  {options.psychologists.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {scope === "unit" && options.head && (
              <div className="report-unit">
                <label className="field">
                  <span className="field-label">Підрозділ на дату запису</span>
                  <select
                    className="select"
                    aria-label="Підрозділ на дату запису"
                    value={unknown ? "unknown" : unit ? `unit:${unit}` : ""}
                    onChange={(e) => {
                      const value = e.target.value;
                      patch({
                        unit: value.startsWith("unit:") ? value.slice(5) : null,
                        unknown: value === "unknown" ? "1" : null,
                      });
                    }}
                  >
                    <option value="">Оберіть підрозділ</option>
                    <option value="unknown">
                      Без відомостей про підрозділ
                    </option>
                    {unit && !options.units?.includes(unit) && (
                      <option value={`unit:${unit}`}>{unit}</option>
                    )}
                    {options.units?.map((name) => (
                      <option key={name} value={`unit:${name}`}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            <div className="report-dates">
              <label className="field">
                <span className="field-label">Від</span>
                <DateField
                  value={start}
                  onChange={(value) => patch({ from: value })}
                />
              </label>
              <label className="field">
                <span className="field-label">До</span>
                <DateField
                  value={end}
                  onChange={(value) => patch({ to: value })}
                />
              </label>
            </div>
            <label className="field">
              <span className="field-label">Напрям роботи</span>
              <select
                className="select"
                aria-label="Напрям роботи"
                value={dir || ""}
                onChange={(e) => patch({ direction: e.target.value })}
              >
                <option value="">Усі напрями</option>
                {ACTIVITY_TYPES.map((a) => (
                  <option key={a.value} value={a.value}>
                    {a.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="report-filter-tools">
            <div
              className="report-periods"
              role="group"
              aria-label="Швидкий вибір періоду"
            >
              {Object.entries(periods).map(([key, label]) => {
                const [from, to] = range(key);
                return (
                  <button
                    key={key}
                    type="button"
                    className="btn ghost small"
                    aria-pressed={start === from && end === to}
                    onClick={() => patch({ from, to })}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className="btn ghost small"
              disabled={!valid || refreshing}
              onClick={refresh}
            >
              Оновити звіт
            </button>
          </div>
          <details className="report-section-picker">
            <summary>
              Розділи звіту{" "}
              <span>
                {selected.length} з {available.length}
              </span>
            </summary>
            <div className="report-sections">
              {available.map((k) => (
                <label key={k}>
                  <input
                    type="checkbox"
                    checked={selected.includes(k)}
                    disabled={selected.length === 1 && selected.includes(k)}
                    onChange={(e) =>
                      patch({
                        sections: (e.target.checked
                          ? [...selected, k]
                          : selected.filter((s) => s !== k)
                        ).join(","),
                      })
                    }
                  />{" "}
                  {sections[k]}
                </label>
              ))}
            </div>
          </details>
        </section>
      )}
      {error ? (
        <div role="alert" className="workspace-panel report-message">
          <p>{error.message}</p>
          {![403, 404].includes(error.status) && (
            <button
              type="button"
              className="btn ghost small"
              onClick={() => {
                if (optionState?.error) {
                  setOptionState(null);
                  retryOptions((n) => n + 1);
                } else refresh();
              }}
            >
              Спробувати ще раз
            </button>
          )}
        </div>
      ) : !options ? (
        <p role="status" className="hint">
          Завантаження параметрів звіту…
        </p>
      ) : (
        !valid && (
          <p role="status" className="workspace-panel report-message">
            {needsUnit
              ? "Оберіть підрозділ, щоб сформувати звіт."
              : "Укажіть дійсний період: дата «Від» має бути не пізнішою за дату «До»."}
          </p>
        )
      )}
      {!error && valid && options && (!matchingData || refreshing) && (
        <p role="status" className="hint">
          {refreshing ? "Оновлення звіту…" : "Формування звіту…"}
        </p>
      )}
      {matchingData && (!error || ![403, 404].includes(error.status)) && (
        <Results
          key={serialized}
          data={data.value}
          filters={filters}
          admin={options.head}
          params={params}
          patch={patch}
          refresh={refresh}
          refreshing={refreshing || !!error}
          onOpenRecord={onOpenRecord}
        />
      )}
    </div>
  );
}
