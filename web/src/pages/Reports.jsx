import { useReadKey, useUrlParams } from "../hooks/useListView.js";
import FilterLoading from "../components/FilterLoading.jsx";
import StableResults, { ResultBody } from "../components/StableResults.jsx";
import { GuideSlot } from "../help/Guidance.jsx";
import { GuideTrigger } from "../help/Guide.jsx";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import {
  Link,
  useLocation,
  useParams,
} from "react-router-dom";
import { reporting } from "../api/index.js";
import { adaptationStagePath, safeReturn } from "../lib/clinical-workflow.jsx";
import { downloadBase64 } from "../lib/downloads.js";
import { useRetryFocus } from "../lib/focus.js";
import { readErrorMessage } from "../lib/request-errors.js";
import { fmtDate } from "../lib/people.js";
import { GROUP_METHODS } from "../lib/test-labels.js";
import { ACTIVITY_TYPES } from "../data.js";
import Icon from "../components/Icon.jsx";
import DateField from "../components/DateField.jsx";
import FilterMultiSelect from "../components/FilterMultiSelect.jsx";
import useReportSource from "../hooks/useReportSource.js";
import "./reports.css";

const sections = {
  events: "Заходи календаря",
  recovery: "Відновлювальні зустрічі",
  visits: "Прийоми",
  tests: "Результати методик",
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
const accessDenied = (error) => [401, 403, 404].includes(error.status);

const unknownStatuses = Object.fromEntries(
  ["completed", "planned", "postponed", "draft", "overdue", "cancelled"].map((key) => [key, "–"]),
);
// The heading the server gives a scope, as far as the selected filters define it.
function scopeTitle({ scope, unit, psychologist }, staff) {
  if (scope === "centre") return "Центр";
  if (scope === "unit") return unit || "Підрозділ не вказано";
  // Without other staff to choose from, the only option is the user.
  const person = scope === "psychologist" &&
    (psychologist ? staff.find(({ id }) => id === psychologist) : staff.length === 1 && staff[0]);
  return person ? person.name : "Звіт за вибраними параметрами";
}
// Keeps the report layout while a preview is awaited. Everything here comes from
// the selected filters and the user's options, never from an earlier response.
// The dash in running text is about as wide as a digit, so lines wrap the same way.
function neutralReport(filters, staff) {
  const has = (key) => filters.sections.includes(key);
  return {
    pending: true,
    title: scopeTitle(filters, staff),
    counts: Object.fromEntries(filters.sections.map((key) => [key, null])),
    rows: {},
    can_issue: false,
    recovery_attendance: has("recovery") ? { visits: "–", unknown: 0 } : null,
    schedule_counts: has("events") ? { completed: "–", total: "–", percent: null } : null,
    event_statuses: has("events") ? unknownStatuses : null,
  };
}
function defaultSection(counts) {
  const visible = Object.keys(sections).filter((key) => Object.hasOwn(counts, key));
  return visible.find((key) => counts[key] > 0) || visible[0];
}
function PersonalPrint({ filters, version, activePrintRef, disabled }) {
  const [job, setJob] = useState(null);
  const { busy, error } = job || {};
  useLayoutEffect(() => () => {
    activePrintRef.current = null;
  }, [activePrintRef]);
  async function save(format) {
    const token = { version };
    activePrintRef.current = token;
    setJob({ busy: format });
    try {
      const file = await reporting.printPerson(format, filters, version);
      if (activePrintRef.current === token) {
        downloadBase64(file.data, file.mime, file.filename);
        setJob(null);
      }
    } catch (e) {
      if (activePrintRef.current === token) setJob({ error: e.message });
    } finally {
      if (activePrintRef.current === token) activePrintRef.current = null;
    }
  }
  return (
    <div>
      <div className="catalog-actions" role="group" aria-label="Друк КПС">
        {["pdf", "doc"].map((fmt) => (
          <button
            key={fmt}
            type="button"
            className="btn ghost small"
            disabled={disabled || !!busy}
            onClick={() => save(fmt)}
          >
            {busy === fmt ? "Формування…" : "Друк КПС · " + fmt.toUpperCase()}
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
function Downloads({ row, access, onError, disabled }) {
  const [busy, setBusy] = useState(false);
  const download = useRef(null);
  useLayoutEffect(() => () => { download.current = null; }, [disabled]);
  return (
    <div className="catalog-actions">
      {["pdf", "docx", "doc"].map((fmt) => (
        <button
          key={fmt}
          className="btn ghost small"
          disabled={busy || disabled}
          onClick={async () => {
            const granted = access.current;
            const token = {};
            download.current = token;
            const current = () => download.current === token && access.current === granted;
            setBusy(true);
            try {
              const f = await reporting.download(row.id, fmt);
              if (current()) downloadBase64(f.data, f.mime, f.filename);
            } catch (e) {
              if (current()) onError(e.message);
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
// The panel, its heading and focus outlive a change of filters; the form and the
// registered copies belong to one confirmed report and are dropped with it.
function Issuance({ data, previewRead, filters, canIssue, refresh, refreshing, waiting, onLoaded }) {
  const session = JSON.stringify([filters, !!data.pending]);
  const [shown, setShown] = useState(session);
  const [form, setForm] = useState(null);
  const [denied, setDenied] = useState(false);
  const heading = useRef(null);
  if (shown !== session) {
    setShown(session);
    setForm(null);
    setDenied(false);
  }
  // A refreshed report may withdraw the permission while the form is open.
  if (form && !data.can_issue) setForm(null);
  const begin = (previous = null, page = 0) => setForm({ key: crypto.randomUUID(), previous, page });
  return (
    <section
      className="workspace-panel report-copies"
      aria-labelledby="report-copies"
    >
      <div className="workspace-section-head">
        <h2 id="report-copies" ref={heading} tabIndex={-1}>
          Зареєстровані примірники
        </h2>
        {(canIssue || data.can_issue) && (
          <button
            className="btn primary small"
            disabled={!data.can_issue || denied || !!form || refreshing}
            onClick={() => begin()}
          >
            Підготувати примірник
          </button>
        )}
      </div>
      <Copies
        key={session}
        data={data}
        previewRead={previewRead}
        filters={filters}
        refresh={refresh}
        refreshing={refreshing}
        waiting={waiting}
        form={form}
        onBegin={begin}
        onClose={(key) => setForm((current) => current?.key === key ? null : current)}
        onAccess={(allowed) => {
          setDenied(!allowed);
          if (!allowed) setForm(null);
        }}
        onLoaded={onLoaded}
        heading={heading}
      />
    </section>
  );
}
function Copies({
  data, previewRead, filters, refresh, refreshing, waiting, form, onBegin, onClose, onAccess, onLoaded, heading,
}) {
  const [copies, setCopies] = useState(null),
    [busy, setBusy] = useState(false),
    [err, setError] = useState(""),
    [revision, reload] = useState(0),
    [page, setPage] = useState(0),
    [notice, setNotice] = useState(""),
    [sourceConflict, setSourceConflict] = useState(null),
    [formKey, setFormKey] = useState(null);
  const open = !!form;
  const previous = form?.previous;
  if (form && form.key !== formKey) {
    setFormKey(form.key);
    setError("");
    setNotice("");
  }
  // The conflict belongs to the preview, even if the registration is reopened.
  // Only a successful read started after the 409 can resolve it.
  if (sourceConflict && previewRead.id > sourceConflict.through) setSourceConflict(null);
  const formHeading = useRef(null);
  const feedback = useRef(null);
  const ownedFocus = useRef(false);
  // The outcome of a download or an issue started before the access was lost is dropped.
  const access = useRef(null);
  useLayoutEffect(() => {
    access.current = {};
    return () => { access.current = null; };
  }, []);
  const serialized = JSON.stringify(filters);
  const copyKey = useReadKey(JSON.stringify([serialized, revision, page]), data);
  function changePage(next) {
    setPage(next);
    heading.current?.focus();
  }
  const currentCopies = copies?.key === copyKey ? copies : null;
  const past = currentCopies?.items || [];
  const loaded = !!currentCopies?.items;
  const approved = !data.pending;
  // Only the current read can confirm a revision. A page boundary is not
  // evidence of supersession. The API returns one extra row for pagination.
  const source = previous && past.find((row) => row.id === previous.id);
  const unverified = !!previous && source?.superseded !== false;
  const successor = unverified && past.find((row) => row.previous_id === previous.id && row.superseded === false);
  const blocked = busy || !!sourceConflict || refreshing || !data.can_issue || unverified;
  useEffect(() => {
    const target = open ? formHeading.current : feedback.current;
    if (!target) {
      if (ownedFocus.current && document.activeElement === document.body)
        heading.current?.focus({ preventScroll: true });
      ownedFocus.current = false;
      return;
    }
    // Disabling either the submit or refresh button can leave focus on BODY.
    // Restore the copies heading only if the disappearing UI last held focus.
    const region = target.closest("form") || target;
    const remember = (event) => { ownedFocus.current = region.contains(event.target); };
    document.addEventListener("focusin", remember);
    target.focus();
    return () => document.removeEventListener("focusin", remember);
  }, [open, notice, formKey, heading]);
  const settle = useEffectEvent((result, allowed) => {
    setCopies({ key: copyKey, ...result });
    if (allowed === false) {
      access.current = {};
      setError("");
      setNotice("");
    }
    if (allowed !== undefined) onAccess(allowed);
    onLoaded();
  });
  useEffect(() => {
    let live = true;
    if (!approved) return;
    const granted = access.current;
    reporting
      .copies(JSON.parse(serialized), page * 50)
      .then((items) => {
        if (live && access.current === granted) settle({ items }, true);
      })
      .catch((e) => {
        if (live && access.current === granted) settle({ error: readErrorMessage(e) }, accessDenied(e) ? false : undefined);
      });
    return () => {
      live = false;
    };
  }, [serialized, page, copyKey, approved]);
  return (
    <>
      {formKey && !data.can_issue && <p role="status">Видача примірників для цього звіту недоступна.</p>}
      {open && sourceConflict && (
        <div className="report-message">
          <p role="alert" className="ef-error">{sourceConflict.message}</p>
          <button type="button" className="text-btn" onClick={refresh}>
            Оновити дані звіту
          </button>
        </div>
      )}
      {err && (
        <div className="report-message">
          <p role="alert" className="ef-error">
            {err}
          </p>
          {!open && (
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
          )}
        </div>
      )}
      {open && (
        <form
          className="report-issue qt-no-print"
          onSubmit={async (e) => {
            e.preventDefault();
            if (blocked) return;
            const fields = new FormData(e.currentTarget);
            const granted = access.current;
            setBusy(true);
            setError("");
            try {
              const issued = await reporting.issue(form.key, {
                filters,
                version: data.version,
                recipient: fields.get("recipient"),
                number: fields.get("number"),
                previous_id: source?.id || null,
                reason: fields.get("reason") || "",
              });
              if (access.current !== granted) return;
              onClose(form.key);
              setPage(0);
              reload((v) => v + 1);
              setNotice(`Примірник № ${issued.number} зареєстровано`);
            } catch (err) {
              if (access.current !== granted) return;
              if (err.status === 409 && err.message.startsWith("Джерела змінилися")) {
                setSourceConflict({ through: previewRead.latest(), message: readErrorMessage(err) });
                return;
              }
              setError(readErrorMessage(err));
              if (accessDenied(err)) {
                access.current = {};
                setCopies(null);
                onAccess(false);
                return;
              }
              // A conflict can mean either a duplicate number or a newer copy.
              if (previous && err.status === 409) reload((v) => v + 1);
            } finally {
              setBusy(false);
            }
          }}
        >
          <h3 ref={formHeading} tabIndex={-1}>
            {previous ? "Нова редакція" : "Перевірка перед видачею"}
          </h3>
          {previous && (
            <p aria-live="polite">
              {currentCopies ? "Попередній примірник" : "Перевіряємо примірник"} № {previous.number}
            </p>
          )}
          {unverified && currentCopies && (
            <p role="status">
              {currentCopies.error ? "Примірник не перевірено. Повторіть завантаження списку."
                : successor || source?.superseded ? "Є новіша редакція. Оберіть її за основу й перевірте введені дані."
                : "Примірник не підтверджено на цій сторінці. Знайдіть його у списку або виберіть інший."}
              {successor && (
                <> <button type="button" className="text-btn" disabled={busy} onClick={() => onBegin(successor, page)}>
                  Взяти за основу № {successor.number}
                </button></>
              )}
              {loaded && !source && !successor && page !== form.page && (
                <> <button type="button" className="text-btn" onClick={() => changePage(form.page)}>
                  Повернутися на сторінку {form.page + 1}
                </button></>
              )}
            </p>
          )}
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
              disabled={blocked}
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
              onClick={() => {
                onClose(form.key);
                setError("");
                heading.current?.focus();
              }}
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
      <StableResults scope={data.version} keepRows={approved && copies?.items?.length} pending={!currentCopies && (approved || waiting) && (!err || !!copies)}>
      {currentCopies?.error && <p role="alert">{currentCopies.error}{" "}<button className="text-btn" onClick={() => reload(v => v + 1)}>Повторити</button></p>}
      {!currentCopies && !err && (approved || waiting
        ? <FilterLoading announce={!!approved}>Завантаження примірників…</FilterLoading>
        : <p className="hint">…</p>)}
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
            <Downloads row={row} access={access} onError={setError} disabled={refreshing} />
            {data.can_issue && (!open || (unverified && !successor)) && row.superseded === false && (
              <button className="text-btn" disabled={refreshing || busy} onClick={() => onBegin(row, page)}>
                {open ? "Взяти за основу" : "Нова редакція"}
              </button>
            )}
          </div>
        </article>
      ))}
      </StableResults>
      {(page > 0 || past.length > 50) && (
        <div className="catalog-actions">
          <button
            className="btn ghost small"
            disabled={!page}
            onClick={() => changePage(page - 1)}
          >
            Попередні
          </button>
          <button
            className="btn ghost small"
            disabled={past.length <= 50}
            onClick={() => changePage(page + 1)}
          >
            Наступні
          </button>
        </div>
      )}
    </>
  );
}
// The place of the number stays, a quick answer replaces it without showing the dots.
function ValueWait() {
  return <span className="value-wait">…</span>;
}
function Results({
  data,
  previewRead,
  filters,
  admin,
  canIssue,
  refresh,
  refreshing,
  status,
  activePrintRef,
  onPreviewFailure,
  onOpenRecord,
  params,
  patch,
}) {
  // A failed preview keeps the neutral layout but is no longer loading.
  const waiting = !!data.pending && !!status;
  const sectionParam = params.get("view");
  const visibleSections = Object.keys(sections).filter((key) =>
    Object.hasOwn(data.counts, key),
  );
  // The default section depends on the counts, so keep the open one until they arrive.
  const [openSection, setOpenSection] = useState(null);
  const section = Object.hasOwn(data.counts, sectionParam)
    ? sectionParam
    : data.pending && Object.hasOwn(data.counts, openSection)
      ? openSection
      : defaultSection(data.counts);
  if (!data.pending && section && openSection !== section) setOpenSection(section);
  const last = Math.max(0, Math.ceil(data.counts[section] / 50) - 1);
  const requestedPage = Number(params.get("page"));
  const page =
    sectionParam === section && Number.isSafeInteger(requestedPage)
      ? Math.max(0, Math.min(last, requestedPage - 1))
      : 0;
  const [detail, setDetail] = useState(null);
  if (data.pending && detail) setDetail(null);
  const [copiesLoaded, setCopiesLoaded] = useState(false);
  if (data.pending && copiesLoaded) setCopiesLoaded(false);
  const location = useLocation();
  const version = data.version;
  const serialized = JSON.stringify(filters);
  const detailScope = JSON.stringify([section, serialized, version, data.as_of]);
  const detailKey = useReadKey(JSON.stringify([detailScope, page]), data);
  const rowsHeading = useRef(null);
  function showRows(nextSection, nextPage = 0) {
    patch({ view: nextSection, page: nextPage ? nextPage + 1 : null });
    rowsHeading.current?.focus({ preventScroll: true });
    rowsHeading.current?.scrollIntoView({ block: "start" });
  }
  const denyDetail = useEffectEvent(onPreviewFailure);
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
        if (!live) return;
        if (accessDenied(e)) denyDetail(e);
        else setDetail({ key: detailKey, error: e.message });
      });
    return () => {
      live = false;
    };
  }, [section, page, serialized, version, detailKey]);
  const pageDetail = detail?.key === detailKey ? detail : null;
  const items = page ? pageDetail?.items : data.rows[section];
  const error = page ? pageDetail?.error : "";
  const returnToSource = useReportSource(!!items && !refreshing);

  const year = filters.start.slice(0, 4);
  const annual = filters.start === year + "-01-01" && filters.end === year + "-12-31";
  const events = data.event_statuses;
  const trainingHours = Object.values(data.training_hours || {});
  return (
    <>
      <section
        className="workspace-panel report-overview"
        aria-label="Підсумки звіту"
      >
        <StableResults pending={waiting} className="report-overview-head">
        <div className="workspace-section-head">
          <div>
            <h2>{data.title}</h2>
            {data.family_relation && (
              <p>Родинний зв’язок · {data.family_relation}</p>
            )}
            <p>
              {fmtDate(filters.start)} — {fmtDate(filters.end)}
            </p>
          </div>
          {filters.scope === "person" && (
            <PersonalPrint
              key={JSON.stringify([serialized, version, refreshing])}
              filters={filters}
              version={version}
              activePrintRef={activePrintRef}
              disabled={refreshing}
            />
          )}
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
        </StableResults>
        <div className="report-total">
          <strong>{data.pending ? <ValueWait /> : data.people}</strong>
          <span>Підтверджено осіб за період</span>
        </div>
        <div className="report-metrics">
          {visibleSections.map((k) => (
            <button
              type="button"
              className="report-metric"
              key={k}
              aria-pressed={section === k}
              disabled={data.pending}
              data-guide={k === visibleSections.find((key) => data.counts[key] > 0) ? "report.metric" : undefined}
              aria-controls="report-records"
              onClick={() => showRows(k)}
            >
              <span>{sections[k]}</span> <strong>{data.counts[k] ?? <ValueWait />}</strong>
            </button>
          ))}
        </div>
        {!section && (
          <p className="hint">За вибраними розділами немає доступних даних.</p>
        )}
        <small className="sub">
          Станом на{" "}
          {data.pending ? <ValueWait /> : new Date(data.as_of).toLocaleString("uk-UA", {
            timeZone: "Europe/Kyiv",
          })}
          {waiting && <FilterLoading inline> · {status}</FilterLoading>}
        </small>
        {/* Each disclosure reserves its own height, so an open one does not move the next. */}
        {filters.scope === "psychologist" && (
          <StableResults pending={waiting}>
          <details className="report-extra">
            <summary>
              Контроль службового навантаження за {year} рік
            </summary>
            {data.workload ? (
              <>
                <dl className="workload-lines">
                  {data.workload.lines.map((r) => (
                    <div key={r.label + r.unit}>
                      <dt>{r.label}</dt>
                      <dd>
                        {r.formatted_amount ?? (r.amount == null
                          ? "Дані не обліковувалися"
                          : r.amount + " " + r.unit)}
                      </dd>
                    </div>
                  ))}
                </dl>
                <p className="hint">
                  Річну чисельність для розрахунку відсотків не вказано.
                </p>
              </>
            ) : annual ? (
              <p>{data.pending ? <ValueWait /> : "Даних за рік немає."}</p>
            ) : (
              <button
                type="button"
                className="text-btn"
                onClick={() => patch({ from: year + "-01-01", to: year + "-12-31", page: null })}
              >
                Переглянути річну роботу
              </button>
            )}
          </details>
          </StableResults>
        )}
        <StableResults pending={waiting}>
        {["events", "recovery", "training", "tests"].some((key) => Object.hasOwn(data.counts, key)) && (
          <details className="report-extra">
            <summary>Додаткові показники</summary>
            {Object.hasOwn(data.counts, "training") && !trainingHours.length && (
              <p>ППсП · {data.pending ? <ValueWait /> : "занять немає"}</p>
            )}
            {trainingHours.map((v) => (
              <p key={v.minutes || "unknown"}>
                ППсП · {v.sum == null ? "Години не вказано" : Number(v.sum).toLocaleString("uk-UA") + " навч. год"} ·{" "}
                {v.minutes ? v.minutes + " хв / год" : "тривалість невідома"}
                {v.sum != null && v.missing > 0 && " · є незаповнені години"}
              </p>
            ))}
            {Object.hasOwn(data.counts, "tests") && (
              <p>Іменний скринінг · осіб: {data.pending ? <ValueWait /> : data.named_screening ?? 0}</p>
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
        </StableResults>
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
            <span className="hint report-range">
              {data.counts[section] > 0 &&
                `${page * 50 + 1}–${Math.min((page + 1) * 50, data.counts[section])} з ${data.counts[section]}`}
            </span>
          </div>
          {!data.pending && <p key={detailScope + page} id="report-source-notice" role="status" />}
          <StableResults scope={detailScope} keepRows={!data.pending && !error && (!items || items.length)}
            pending={!items && !error && (!data.pending || waiting)}>
          {error ? (
            <p role="alert">
              {error}{" "}
              <button className="text-btn" onClick={refresh}>
                Оновити звіт
              </button>
            </p>
          ) : !items ? (
            data.pending && !waiting ? <p>…</p>
              : <FilterLoading announce={!data.pending}>Завантаження…</FilterLoading>
          ) : items.length ? (
            items.map((r) => {
              const source = r.source;
              const adaptationPath = source?.period_id
                ? adaptationStagePath(source.period_id, source.stage_id)
                : null;
              const path = adaptationPath
                ? adaptationPath + (source.document_id ? "&document=" + source.document_id : "")
                : r.url;
              const label = source?.document_id ? "Відкрити довідку"
                : adaptationPath ? "Відкрити етап"
                  : source?.event_id ? "Відкрити протокол" : "Відкрити запис";
              const detail = r.detail || source?.document_number;
              return (
                <article className="report-row" key={r.id}>
                  <time dateTime={r.date}>{fmtDate(r.date)}</time>
                  <div>
                    <strong>{GROUP_METHODS[source?.method] || r.title}</strong>
                    {r.unit && <small className="sub">{r.unit}</small>}
                    {detail && <p>{detail}</p>}
                  </div>
                  <div className="report-row-actions">
                    {section === "screening" && (
                      <small>
                        {r.population
                          ? `Охоплення: ${r.received} / ${r.population} (${Math.round((100 * r.received) / r.population)}%)`
                          : "Охоплення не визначено"}
                      </small>
                    )}
                    {path ? (
                      <Link
                        id={"report-source-" + r.id}
                        className="report-record-link"
                        to={path}
                        state={{
                          fromReport: true,
                          returnTo: location.pathname + location.search,
                          returnState: returnToSource(r.id),
                        }}
                      >
                        {label} <Icon name="chevron" size={14} />
                      </Link>
                    ) : (
                      (source?.event_id || recordDrawers[section]) && (
                        <button
                          id={"report-source-" + r.id}
                          className="text-btn"
                          type="button"
                          onClick={() => source?.event_id
                            ? onOpenRecord("event", source.event_id, returnToSource(r.id), source.method)
                            : onOpenRecord(recordDrawers[section], r.id, returnToSource(r.id))}
                        >
                          {label} <Icon name="chevron" size={14} />
                        </button>
                      )
                    )}
                  </div>
                </article>
              );
            })
          ) : (
            <p>За вибраними умовами записів немає.</p>
          )}
          </StableResults>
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
        <StableResults pending={!copiesLoaded && (!data.pending || waiting)} className="report-copies-region">
        <Issuance
          data={data}
          previewRead={previewRead}
          filters={filters}
          canIssue={canIssue}
          refresh={refresh}
          refreshing={refreshing}
          waiting={waiting}
          onLoaded={() => setCopiesLoaded(true)}
        />
        </StableResults>
      )}
    </>
  );
}
export default function Reports({ onOpenRecord, onAccessDenied, sourceRevision = 0 }) {
  const location = useLocation();
  const { id } = useParams(),
    [params, edit] = useUrlParams();
  const [optionState, setOptionState] = useState(null);
  const [data, setData] = useState(null);
  const [hasPreview, setHasPreview] = useState(false);
  const [failure, setFailure] = useState(null);
  const [optionRetry, retryOptions] = useState(0);
  const [retry, again] = useState(0);
  const [sectionsOpen, setSectionsOpen] = useState(false);
  const refreshButton = useRef(null);
  const pageHeading = useRef(null);
  const activePrintRef = useRef(null);
  // Counts refusals, so a preview requested before one cannot bring its data back.
  const refusals = useRef(0);
  const previewSequence = useRef(0);
  const options = optionState?.id === id ? optionState?.value : null;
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
    (k) => !id || options?.personal?.sections.includes(k),
  );
  const sectionsIn = (source) => {
    const requested = source.get("sections")?.split(",");
    const selection = available.filter((key) => !requested || requested.includes(key));
    return selection.length ? selection : available;
  };
  const selected = sectionsIn(params);
  const requestedDirections = params.get("direction")?.split(",") || [];
  const allowedDirections = options?.personal?.directions;
  const directions = ACTIVITY_TYPES.filter(({ value }) => requestedDirections.includes(value))
    .map(({ value }) => value);
  const directionOptions = ACTIVITY_TYPES.filter(({ value }) =>
    !allowedDirections || allowedDirections.includes(value) || directions.includes(value),
  ).map(({ value, label }) => ({
    value,
    label,
    disabled: Boolean(allowedDirections && !allowedDirections.includes(value)),
  }));
  const filters = {
    scope,
    start,
    end,
    person,
    psychologist,
    unit: scope === "unit" && !unknown ? unit || null : null,
    unknown_unit: scope === "unit" && unknown,
    ...(directions.length > 1 ? { directions } : { direction: directions[0] ?? null }),
    sections: selected,
  };
  const serialized = JSON.stringify(filters);
  if (data && data.serialized !== serialized) setData(null);
  const requestKey = JSON.stringify([serialized, retry, sourceRevision]);
  const needsUnit = scope === "unit" && !unknown && !unit.trim();
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const invalidDate = !datePattern.test(start) ? "report.from"
    : !datePattern.test(end) || start > end ? "report.to" : null;
  const valid =
    !invalidDate &&
    !needsUnit &&
    (!id || options?.personal?.can_view_summary);
  const refresh = () => again((n) => n + 1);
  const previewFailed = useCallback((error, failedFilters, failedRequest) => {
    if (accessDenied(error)) {
      onAccessDenied?.();
      refusals.current += 1;
      activePrintRef.current = null;
      setData((current) => current?.serialized === failedFilters ? null : current);
    }
    setFailure({ key: failedRequest, error });
  }, [onAccessDenied]);
  function patch(values) {
    edit((p) => {
      if (!Object.hasOwn(values, "view")) p.delete("page");
      for (const [k, v] of Object.entries(values)) {
        if (v !== null && v !== undefined) p.set(k, v);
        else p.delete(k);
      }
    });
  }
  function toggleSection(key, checked) {
    edit((p) => {
      const others = sectionsIn(p).filter((s) => s !== key);
      // At least one section always stays.
      if (checked || others.length) p.set("sections", (checked ? [...others, key] : others).join(","));
      p.delete("page");
    });
  }
  useEffect(() => {
    let live = true;
    Promise.all([
      reporting.options(),
      id ? reporting.personOptions(id) : null,
    ]).then(
      ([value, personal]) => {
        if (live) setOptionState({ id, value: { ...value, personal } });
      },
      (error) => {
        if (live) setOptionState({ id, error });
      },
    );
    return () => {
      live = false;
    };
  }, [optionRetry, id]);
  useEffect(() => {
    let live = true;
    if (!options || !valid) return;
    const seen = refusals.current;
    const current = () => live && seen === refusals.current;
    const read = { id: ++previewSequence.current, latest: () => previewSequence.current };
    reporting.preview(JSON.parse(serialized)).then(
      (value) => {
        if (current()) {
          if (activePrintRef.current && activePrintRef.current.version !== value.version) {
            activePrintRef.current = null;
          }
          setData({ serialized, requestKey, value, read });
          setHasPreview(true);
          setFailure(null);
        }
      },
      (error) => {
        if (current()) previewFailed(error, serialized, requestKey);
      },
    );
    return () => {
      live = false;
    };
  }, [serialized, valid, options, requestKey, previewFailed]);
  const error =
    (id && options && !options.personal.can_view_summary
      ? { status: 403, message: "Зведений звіт цієї людини недоступний" }
      : null) ||
    (optionState?.id === id && optionState?.error) ||
    (failure?.key === requestKey ? failure.error : null);
  const matchingData = !!(valid && options && data?.serialized === serialized &&
    (!error || !accessDenied(error)));
  const refreshing = !!matchingData && data.requestKey !== requestKey && !error;
  const pending = !error && valid && !!options && !matchingData;
  const returnToRefresh = useRetryFocus(!refreshing, () => refreshButton.current);
  const stale = matchingData && (refreshing || !!error);
  const report = matchingData ? data.value : valid && options && hasPreview ? neutralReport(filters, options.psychologists) : null;
  const status = pending ? "Формування…" : refreshing ? "Оновлення…" : "";
  const hasRecords = matchingData && !stale && Object.values(data.value.counts).some((count) => count > 0);
  const origin = safeReturn(location.state?.returnTo, `/respondents/${id}`);
  const originPath = origin.split("?")[0];
  return (
    <div className="page reports-page" id="workspace-reports">
      <header className="report-page-heading">
        {person && (
          <Link
            className="report-back"
            to={origin}
            state={location.state?.returnState}
          >
            <Icon name="arrow" size={16} />
            {originPath === `/respondents/${id}/report`
              ? "До звіту за тестуванням"
              : originPath === `/respondents/${id}`
                ? "До картки респондента"
                : "Повернутися до запису"}
          </Link>
        )}
        <div className="report-heading-title">
          <h1 ref={pageHeading} tabIndex={-1}>{person ? "Зведений звіт респондента" : "Звіти"}</h1>
          <GuideTrigger topic="reports" capabilities={{
            summaryReport: Boolean(person && options?.personal?.can_view_summary),
            issueReport: Boolean(matchingData && data?.value?.can_issue),
          }} />
        </div>
        {!person && options && !options.head && (
          <p>Підсумки вашої роботи за вибраний період</p>
        )}
      </header>
      {options && (!id || options.personal.can_view_summary) && (
        <section
          className="workspace-panel report-filters"
          aria-label="Параметри звіту"
        >
          <GuideSlot ambient goals={person ? "report person-report" : "report"} number={person ? 5 : 2}
            person={person || undefined} targetScope="workspace-reports"
            target={invalidDate || (needsUnit && options.head ? "report.unit"
              : hasRecords ? "report.metric" : refreshing ? "report.from" : "report.refresh")}
            action={person ? "Виберіть період. Після оновлення звірте розділи та за потреби скористайтеся «Друк КПС»."
              : "Виберіть період та область. Після оновлення звірте показники й відкрийте потрібний розділ."} />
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
            {scope === "psychologist" &&
              (options?.head || options?.can_select_staff) && (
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
                    data-guide="report.unit"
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
            <div className="report-dates" role="group" aria-label="Період звіту">
              <div className="field">
                <label className="field-label" htmlFor="summary-report-from">Від</label>
                <DateField
                  id="summary-report-from"
                  data-guide="report.from"
                  value={start}
                  onChange={(value) => patch({ from: value })}
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="summary-report-to">До</label>
                <DateField
                  id="summary-report-to"
                  data-guide="report.to"
                  value={end}
                  onChange={(value) => patch({ to: value })}
                />
              </div>
            </div>
            <FilterMultiSelect
              className="report-direction"
              label="Напрями роботи"
              placeholder={directions.length ? undefined : "Усі напрями"}
              data={directionOptions}
              classNames={{ pillsList: "report-direction-pills" }}
              value={directions}
              onChange={(values) => patch({ direction: values.join(",") || null })}
              clearLabel="Очистити напрями роботи"
            />
            <button data-guide="report.refresh"
              ref={refreshButton}
              type="button"
              className="btn ghost small report-refresh"
              disabled={!valid || refreshing}
              onClick={(event) => {
                if (event.currentTarget === document.activeElement) returnToRefresh();
                refresh();
              }}
            >
              Оновити звіт
            </button>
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
              className="report-section-toggle"
              aria-expanded={sectionsOpen}
              aria-controls="report-section-picker"
              onClick={() => setSectionsOpen((open) => !open)}
            >
              <span>Розділи звіту</span>
              <span className="report-section-count">
                {selected.length} з {available.length}
              </span>
              <Icon name="chevron" size={14} />
            </button>
          </div>
          <div
            id="report-section-picker"
            className="report-sections"
            role="group"
            aria-label="Розділи звіту"
            hidden={!sectionsOpen}
          >
            {available.map((k) => (
              <label key={k}>
                <input
                  type="checkbox"
                  checked={selected.includes(k)}
                  disabled={selected.length === 1 && selected.includes(k)}
                  onChange={(e) => toggleSection(k, e.target.checked)}
                />
                <span>{sections[k]}</span>
              </label>
            ))}
          </div>
        </section>
      )}
      {error ? (
        <div role="alert" className="workspace-panel report-message">
          <p>{error.message}{stale && " Показано попередні дані. Оновіть звіт, щоб продовжити."}</p>
          {![403, 404].includes(error.status) && (
            <button
              type="button"
              className="btn ghost small"
              onClick={() => {
                (matchingData ? pageHeading.current : refreshButton.current || pageHeading.current)
                  ?.focus({ preventScroll: true });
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
        <FilterLoading>Завантаження параметрів звіту…</FilterLoading>
      ) : (
        !valid && (
          <p role="status" className="workspace-panel report-message">
            {needsUnit
              ? "Оберіть підрозділ, щоб сформувати звіт."
              : "Укажіть дійсний період: дата «Від» має бути не пізнішою за дату «До»."}
          </p>
        )
      )}
      <span className="sr-only" role="status">
        {pending ? "Формування звіту…" : ""}
      </span>
      <StableResults
        pending={pending || refreshing}
        className={hasPreview ? "report-results" : ""}
        pastEnd={report && (
          <>
            Звіт закінчується вище.{" "}
            <button
              type="button"
              className="text-btn"
              onClick={() => {
                pageHeading.current?.focus({ preventScroll: true });
                pageHeading.current?.scrollIntoView({ block: "start" });
              }}
            >
              До початку звіту
            </button>
          </>
        )}
      >
      {pending && !report && <FilterLoading announce={false}>Формування звіту…</FilterLoading>}
      <ResultBody locked={stale}>
      {report && (
        <Results
          data={report}
          previewRead={data?.read}
          filters={filters}
          admin={options.head}
          canIssue={options.can_issue}
          params={params}
          patch={patch}
          refresh={refresh}
          refreshing={pending || refreshing || !!error}
          status={status}
          activePrintRef={activePrintRef}
          onPreviewFailure={(error) => previewFailed(error, serialized, requestKey)}
          onOpenRecord={onOpenRecord}
        />
      )}
      </ResultBody>
      {refreshing && <FilterLoading preview>Оновлення · показано попередні дані</FilterLoading>}
      </StableResults>
    </div>
  );
}
