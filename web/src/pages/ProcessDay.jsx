import { GuideSlot } from "../help/Guidance.jsx";
import SelectionReviewLink from "../components/SelectionReviewLink.jsx";
import { GuideDashboardInvite } from "../help/Guide.jsx";
import DateField from "../components/DateField.jsx";
import useListView, { useUrlParams } from "../hooks/useListView.js";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
} from "react-router-dom";
import { workspace, users } from "../api/index.js";
import { ACTIVITY_TYPES, TASK_STATUSES } from "../data.js";
import { kyivDateTime } from "../lib/dates.js";
import { safeReturn } from "../lib/clinical-workflow.jsx";
import { focusElsewhere, useOpenedRow } from "../lib/focus.js";
import { EVENT_STATUSES, eventTimeRange, formatPlanningDate } from "../lib/planning-calendar.js";
import { useProcessWorkspace } from "../lib/use-process-workspace.js";
import FilterLoading from "../components/FilterLoading.jsx";
import WorkQueue from "../components/WorkQueue.jsx";
import StableResults from "../components/StableResults.jsx";
import {
  AdaptationQueue,
  AdaptationRegister,
} from "../components/Adaptation.jsx";
import { CareRegistrationQueue } from "../components/CareCertificates.jsx";
import BrowserNotes from "../components/BrowserNotes.jsx";
import WorkspaceOrganizer from "../components/WorkspaceOrganizer.jsx";
import BasisFields from "../components/BasisFields.jsx";
import { fmtDate } from "../lib/people.js";
import { accessUnchanged, readErrorMessage } from "../lib/request-errors.js";

const todayInKyiv = () => kyivDateTime(new Date().toISOString()).slice(0, 10);

function useRead(read, enabled = true) {
  const [result, setResult] = useState(null),
    [version, retry] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    read(signal)
      .then((data) => {
        if (!signal.aborted) setResult({ read, version, data });
      })
      .catch((err) => {
        if (!signal.aborted) setResult((old) => ({
          read, version, error: readErrorMessage(err),
          previousData: accessUnchanged(err) ? old?.data ?? old?.previousData : undefined,
        }));
      });
    return () => controller.abort();
  }, [read, version, enabled]);
  const reload = useCallback(() => retry((v) => v + 1), []);
  return {
    ...(enabled && result?.read === read && result.version === version
      ? result
      : {}),
    previousData: result?.data ?? result?.previousData,
    retry: reload,
  };
}
function ReadState({ state }) {
  return state.error ? (
    <p className="ef-error" role="alert">
      {state.error}{" "}
      <button data-results-nav className="text-btn" onClick={state.retry}>
        Повторити
      </button>
    </p>
  ) : (
    <p className="hint" role="status">
      Завантаження…
    </p>
  );
}
const scopes = {
  mine: "Закріплені за мною",
  unit: "Активні КПС підрозділу",
  centre: "Активні КПС центру",
};
const queues = {
  day: "День",
  week: "Тиждень",
  overdue: "Прострочені",
  tasks: "Поручення",
  basis: "Підставу не внесено",
};
function useFilters() {
  const [params, edit] = useUrlParams();
  function patch(fields) {
    edit((next) => {
      for (const [k, v] of Object.entries(fields)) {
        if (v) next.set(k, v);
        else next.delete(k);
      }
    });
  }
  return [params, patch];
}
function Birthdays() {
  const read = useCallback(() => users.birthdays(30), []);
  const state = useRead(read);
  return (
    <details className="care-card day-disclosure">
      <summary>Дні народження · найближчі 30 днів</summary>
      {state.data ? (
        state.data.length ? (
          <ul>
            {state.data.map((p) => (
              <li key={p.id}>
                {[p.last_name, p.first_name].filter(Boolean).join(" ") ||
                  p.username}{" "}
                ·{" "}
                {p.days_until === 0
                  ? "сьогодні"
                  : fmtDate(p.birth_date).slice(0, 5)}
              </li>
            ))}
          </ul>
        ) : (
          <p className="hint">На цей період дат немає.</p>
        )
      ) : (
        <ReadState state={state} />
      )}
    </details>
  );
}
// A long queue starts with its first rows, so that the sections below stay within reach.
const PREVIEW = 5;
function DayRows({ data, view, page, all, patch, onOpen, returnRowRef }) {
  const id = useId();
  const list = useRef(null), toggle = useRef(null), asked = useRef(false);
  const { items, total } = data;
  const long = total > PREVIEW + 1;
  const open = !long || all || page > 1;
  const first = (page - 1) * 12 + 1;
  useLayoutEffect(() => {
    const key = returnRowRef.current;
    returnRowRef.current = null;
    if (!key || focusElsewhere(list.current)) return;
    const index = items.findIndex((row) => row.kind + row.id === key);
    // useWorkspaceScroll restores the page independently of the keyboard.
    list.current.querySelectorAll("button")[index]?.focus({ preventScroll: true });
  }, [items, returnRowRef]);
  useLayoutEffect(() => {
    if (!asked.current) return;
    asked.current = false;
    // The first added row takes the place of the button. Folding brings the button back.
    if (open) list.current.querySelectorAll("button")[PREVIEW]?.focus({ preventScroll: true });
    else toggle.current?.scrollIntoView({ block: "nearest" });
  }, [open]);
  return <>
    <ul className="day-rows" id={id} ref={list}>
      {(open ? items : items.slice(0, PREVIEW)).map((row) => (
        <DayRow key={row.kind + row.id} row={row} view={view} onOpen={onOpen} />
      ))}
    </ul>
    {long && (
      <div className="day-more">
        <span className="hint">{open
          ? `${first}–${first + items.length - 1} із ${total}`
          : `Показано ${PREVIEW} із ${total}`}</span>
        {open && total > 12 && <DayPager page={page} total={total} patch={patch} />}
        <button ref={toggle} type="button" className="btn ghost small" aria-expanded={open} aria-controls={id}
          data-results-nav={page > 1 ? "" : undefined}
          onClick={() => {
            asked.current = page === 1;
            patch(open ? { all: null, page: null } : { all: "1" });
          }}>
          {/* Only this page opens here; a longer queue goes on with the pages. */}
          {open ? `Показати перші ${PREVIEW}` : `Показати ще ${items.length - PREVIEW}`}
        </button>
      </div>
    )}
  </>;
}
function DayPager({ page, total, patch }) {
  return <>
    <button data-results-nav className="btn small" disabled={page === 1}
      // An older link has no "all": the first page must not come back folded.
      onClick={() => patch({ page: page - 1, all: "1" })}>
      Попередня
    </button>
    <span>{page} / {Math.ceil(total / 12) || 1}</span>
    <button data-results-nav className="btn small" disabled={page * 12 >= total} onClick={() => patch({ page: page + 1 })}>
      Наступна
    </button>
  </>;
}
function DayRow({ row, view, onOpen }) {
  return (
    <li>
      <button className="day-row" onClick={() => onOpen(row)}>
        <span className="day-when">
          {row.start || (row.due_on ? formatPlanningDate(row.due_on) : "Без строку")}
          {row.start && view !== "day" && <small>{formatPlanningDate(row.due_on)}</small>}
        </span>
        <span className="day-subject">
          <strong>
            {row.label || ACTIVITY_TYPES.find((a) => a.value === row.source)?.label || "Захід"}
          </strong>
          <small>
            {row.kind === "basis"
              ? "Зареєструвати підставу"
              : row.kind === "visit"
                ? [
                    row.control ? "Контрольний прийом" : "Індивідуальний прийом",
                    EVENT_STATUSES.find((s) => s.value === row.state)?.label,
                  ].filter(Boolean).join(" · ")
                : (row.kind === "task" ? TASK_STATUSES : EVENT_STATUSES)
                  .find((s) => s.value === row.state)?.label || ""}
          </small>
        </span>
        <span className="day-open">
          {row.kind === "visit" && (row.state === "completed" ? "Переглянути" : "Відкрити прийом")}
          <span aria-hidden="true"> ›</span>
        </span>
      </button>
    </li>
  );
}
function EmptyDay({ day }) {
  return <p className="workspace-empty">{day
    ? "На цю дату записів немає. Перевірте «Тиждень» або «Поручення»."
    : "У цій черзі записів немає."}</p>;
}

export default function ProcessDay({ currentUser, onOpenTask, onOpenEvent }) {
  const [params, patch] = useFilters(),
    location = useLocation(),
    navigate = useNavigate();
  const [opened, rememberOpened] = useOpenedRow();
  const returnRowRef = useRef(opened || location.state?.focusDay);
  const view = Object.hasOwn(queues, params.get("view"))
      ? params.get("view")
      : "day",
    date = params.get("date") || todayInKyiv(),
    page = Math.max(1, Number(params.get("page")) || 1),
    all = params.get("all") === "1";
  const read = useCallback(
    async (signal) => ({
      ...await workspace.day({ date, view, page, limit: 12 }, signal),
      dayView: view === "day",
    }),
    [date, view, page],
  );
  const state = useRead(read);
  const retry = state.retry;
  useEffect(() => {
    window.addEventListener("oscar:day-updated", retry);
    return () => window.removeEventListener("oscar:day-updated", retry);
  }, [retry]);
  const today = todayInKyiv();
  const getCount = useCallback(
    () => workspace.caseload({ as_of: today, limit: 1 }),
    [today],
  );
  const count = useRead(getCount);
  const returnTo = location.pathname + location.search;
  function open(row) {
    if (row.kind === "task") onOpenTask(row.id);
    else if (row.kind === "event") onOpenEvent(row.id);
    else {
      const focusDay = row.kind + row.id;
      rememberOpened(focusDay);
      navigate(
        "/care/visits/" + row.id + (row.kind === "basis" ? "/basis" : ""),
        { state: { returnTo, returnState: { ...location.state, focusDay } } },
      );
    }
  }
  return (
    <div className="page process-day">
      <header className="process-page-head">
        <div>
          <h1>Робочий стіл</h1>
          <p className="hint">
            {currentUser.first_name} {currentUser.last_name}
          </p>
        </div>
        <div className="quick-actions">
          <SelectionReviewLink user={currentUser} />
          <GuideSlot goals="people visit plan" step="home.people" target="home.people" />
          <Link data-guide="home.people" className="btn primary" to="/respondents" state={{ returnTo }}>
            Знайти респондента
          </Link>
        </div>
      </header>
      <GuideDashboardInvite />
      <div className="day-layout">
        <div className="day-main">
          <section className="care-card day-agenda">
            <GuideSlot ambient goals="work" number={2} target="day.period" action={state.error
              ? "Перевірте повідомлення та повторіть завантаження."
              : "Виберіть дату або потрібну чергу. Відкрийте запис, щоб продовжити роботу."} />
            <div className="workspace-section-head">
              <h2>Моя робота</h2>
              <label className="field">
                <span className="sr-only">Дата робочого дня</span>
                <DateField
                  aria-label="Дата робочого дня"
                  value={date}
                  onChange={(iso) => patch({ date: iso, page: null, all: null })}
                />
              </label>
            </div>
            <div className="workspace-segments" aria-label="Робочі черги" data-guide="day.period" tabIndex={-1}>
              {Object.entries(queues)
                .filter(
                  ([k]) =>
                    k !== "basis" ||
                    state.previousData?.can_register_basis ||
                    view === "basis",
                )
                .map(([k, v]) => (
                  <button
                    key={k}
                    aria-pressed={view === k}
                    className={view === k ? "active" : ""}
                    onClick={() => {
                      if (view !== k || page !== 1) patch({ view: k, page: null, all: null });
                    }}
                  >
                    {v}
                  </button>
                ))}
            </div>
            <StableResults label="Записи черги" holdScroll reserve={!all && page === 1} scope={currentUser.id} keepRows={!state.error && state.previousData?.items?.length} pending={!state.data && !state.error} className="queue-results">
            {state.data ? (
              <>
                {state.data.items.length ? (
                  <DayRows key={view + date} data={state.data} view={view} page={page} all={all} patch={patch} onOpen={open} returnRowRef={returnRowRef} />
                ) : (
                  <EmptyDay day={view === "day"} />
                )}
                {page > 1 && !state.data.items.length && (
                  <div className="day-more"><DayPager page={page} total={state.data.total} patch={patch} /></div>
                )}
              </>
            ) : state.error ? (
              <ReadState state={state} />
            ) : (
              <FilterLoading empty={state.previousData?.total === 0 && <EmptyDay day={state.previousData.dayView} />}>
                Завантаження…
              </FilterLoading>
            )}
            </StableResults>
          </section>
          <WorkQueue compact />
          <AdaptationQueue />
          <AdaptationRegister />
          <CareRegistrationQueue />
        </div>
        <aside className="day-aside">
          <section className="care-card">
            <h2>Поточний супровід</h2>
            {count.data ? (
              <Link
                className="caseload-count"
                to={"/workspace/caseload?as_of=" + today}
                state={{ returnTo }}
              >
                <span>{scopes[count.data.scope]}</span>
                <b>{count.data.total}</b>
                <span aria-hidden="true">›</span>
              </Link>
            ) : (
              <ReadState state={count} />
            )}
            {!count.error && count.data?.scope === "mine" && count.data.total === 0 && (
              <p className="hint">На сьогодні за вами нікого не закріплено. Якщо очікуєте закріплення, зверніться до уповноваженого керівника.</p>
            )}
          </section>
          <BrowserNotes userId={currentUser.id} />
          <WorkspaceOrganizer userId={currentUser.id} />
          <Birthdays />
        </aside>
      </div>
    </div>
  );
}
export function CaseloadPage({ currentUser }) {
  const pilot = useProcessWorkspace(currentUser);
  const [filters, patch, { type, typing, applied }] = useListView("", { as_of: "", search: "", mine: false, cursor: "" });
  const { search, mine } = filters;
  const { cursor } = applied;
  const location = useLocation();
  const date = filters.as_of || todayInKyiv();
  const asOf = applied.as_of || todayInKyiv();
  const read = useCallback(
    () =>
      workspace.caseload({
        as_of: asOf,
        search: applied.search,
        mine: applied.mine,
        cursor: cursor || undefined,
        limit: 30,
      }).then((data) => ({ ...data, filteredMine: applied.mine })),
    [asOf, applied.search, applied.mine, cursor],
  );
  const settled = useRead(read, pilot === true);
  const state = typing ? { ...settled, data: undefined, error: undefined } : settled;
  const emptyNotice = <p className="workspace-empty">За цими умовами карток немає.</p>;
  const home = safeReturn(location.state?.returnTo, "/");
  if (pilot === null) return <p role="status">Завантаження…</p>;
  if (!pilot)
    return (
      <div className="page">
        <Link to="/respondents">Відкрити особовий склад</Link>
      </div>
    );
  return (
    <div className="page process-day">
      <Link className="report-back" to={home}>
        ← До робочого столу
      </Link>
      <header className="process-page-head">
        <h1>{scopes[state.previousData?.scope] || "Поточний супровід"}</h1>
        {!state.error && state.previousData?.total != null && (
          <span className="page-counter" aria-hidden={!state.data || undefined}>{state.previousData.total} КПС</span>
        )}
      </header>
      <div className="day-filters">
        <label className="field">
          Станом на
          <DateField aria-label="Станом на"
            value={date}
            max={todayInKyiv()}
            onChange={(iso) => patch({ as_of: iso, cursor: null })}
          />
        </label>
        <label className="field">
          Пошук
          <input
            className="input"
            type="search"
            value={search}
            placeholder="ПІБ, логін або ІПН"
            maxLength={160}
            onChange={(e) => type({ search: e.target.value, cursor: null })}
          />
        </label>
        {(mine || state.previousData?.filteredMine || state.previousData?.scope !== "mine") && (
          <label className="check">
            <input
              type="checkbox"
              checked={mine}
              onChange={(e) =>
                patch({ mine: e.target.checked, cursor: "" })
              }
            />
            Закріплені за мною
          </label>
        )}
      </div>
      <StableResults label="Перелік КПС" holdScroll typing={typing} scope={currentUser.id} keepRows={!state.error && state.previousData?.items?.length} pending={!state.data && !state.error}>
      {state.data ? (
        <>
          {state.data.coverage_status === "current_only" ? (
            <p className="workspace-empty">
              Для минулої дати бракує історії складу КПС.{" "}
              <button
                className="text-btn"
                onClick={() => patch({ as_of: todayInKyiv(), cursor: null })}
              >
                Показати на сьогодні
              </button>
            </p>
          ) : (
            <>
              {["confirmed_postings", "confirmed"].includes(state.data.coverage_status) && (
                <p className="hint caseload-coverage">
                  {state.data.coverage_status === "confirmed_postings"
                    ? "Враховано закріплення фахівців із підтвердженим місцем роботи."
                    : mine
                      ? "Враховано чинні закріплення за вами на сьогодні."
                      : "Враховано чинні закріплення фахівців підрозділу."}
                </p>
              )}
              {state.data.items.length ? (
                <ul className="day-rows">
                  {state.data.items.map((p) => (
                    <li key={p.id}>
                      <Link
                        to={"/respondents/" + p.id}
                        state={{
                          returnTo: location.pathname + location.search,
                        }}
                        className="day-row"
                      >
                        <strong>{p.label}</strong>
                        <span aria-hidden="true">›</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                emptyNotice
              )}
              {(cursor || state.data.next_cursor) && (
                <div className="care-actions">
                  {state.data.previous_cursor && (
                    <button data-results-nav className="btn small" onClick={() => patch({ cursor: state.data.previous_cursor })}>Попередня сторінка</button>
                  )}
                  {cursor && (
                    <button
                      data-results-nav className="btn small"
                      onClick={() => patch({ cursor: null })}
                    >
                      На початок
                    </button>
                  )}
                  {state.data.next_cursor && (
                    <button
                      data-results-nav className="btn small"
                      onClick={() => patch({ cursor: state.data.next_cursor })}
                    >
                      Наступна сторінка
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </>
      ) : state.error ? (
        <ReadState state={state} />
      ) : (
        <FilterLoading typing={typing} empty={state.previousData?.total === 0 &&
          state.previousData.coverage_status !== "current_only" && emptyNotice}>
          Завантаження…
        </FilterLoading>
      )}
      </StableResults>
    </div>
  );
}
export function BasisPage() {
  const { id } = useParams(),
    navigate = useNavigate(),
    location = useLocation();
  const read = useCallback(() => workspace.basis(id), [id]),
    state = useRead(read);
  const [draft, setDraft] = useState(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const back = safeReturn(location.state?.returnTo, "/?view=basis");
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await workspace.registerBasis(id, {
        ...draft,
        revision: state.data.revision,
      });
      navigate(back, { replace: true, state: location.state?.returnState });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="page process-day">
      <Link className="report-back" to={back} state={location.state?.returnState}>
        {back.startsWith("/care/visits/") ? "← До прийому" : "← До черги"}
      </Link>
      <header className="process-page-head">
        <h1>Підстава прийому</h1>
      </header>
      {state.data ? (
        <form className="care-card basis-form" onSubmit={save}>
          <h2>
            {state.data.person} · {fmtDate(state.data.date)}
          </h2>
          <p className="hint">
            {[
              eventTimeRange(state.data.start_time, state.data.end_time),
              state.data.psychologist,
              EVENT_STATUSES.find((status) => status.value === state.data.status)?.label,
            ].filter(Boolean).join(" · ")}
          </p>
          <BasisFields
            notes={draft || state.data.basis}
            setNotes={(apply) =>
              setDraft((old) => apply(old || state.data.basis))
            }
            disabled={busy || !!state.data.basis.basis}
          />
          {error && (
            <p className="ef-error" role="alert">
              {error}
            </p>
          )}
          {!state.data.basis.basis && (
            <button className="btn primary" disabled={busy || !draft?.basis}>
              Зареєструвати підставу
            </button>
          )}
        </form>
      ) : (
        <ReadState state={state} />
      )}
    </div>
  );
}
