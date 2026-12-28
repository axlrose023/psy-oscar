import { useDebouncedSearch, useReadKey } from "../hooks/useListView.js";
import { readErrorMessage } from "../lib/request-errors.js";
import FilterLoading from "../components/FilterLoading.jsx";
import StableResults from "../components/StableResults.jsx";
import { useGuidance } from "../help/guidance-context.js";
import { GuideSlot } from "../help/Guidance.jsx";
import RespondentPicker from "../components/RespondentPicker.jsx";
import { additionalLabel } from "../lib/additional-work.js";
import PlanningFilters, { PlanningEmpty, PlanningStatuses } from "../components/PlanningFilters.jsx";
import FilterMultiSelect from "../components/FilterMultiSelect.jsx";
import { useRef, useState, useMemo, useEffect, useCallback } from "react";
import { events as eventsApi } from "../api/index.js";
import { ACTIVITY_TYPES, PERSONNEL_CATEGORIES } from "../data.js";
import { StatusBadge } from "../components/StatusBadge.jsx";
import DateField from "../components/DateField.jsx";
import Icon from "../components/Icon.jsx";
import {
  EVENT_STATUSES,
  formatPlanningDate,
  kyivCalendarDay,
} from "../lib/planning-calendar.js";
import { lazy, Suspense } from "react";
import { useUiFeatures } from "../lib/ui-features.js";
import { useClinicalWorkflow } from "../lib/clinical-workflow.jsx";
import { Link, useLocation, useSearchParams } from "react-router-dom";
const CalendarPlanning = lazy(() => import("./CalendarPlanning.jsx"));
const GROUP_STUDY_TYPES = ["spd", "screening"];

function dateInPeriod(cursor, { from, to }) {
  if (from && cursor < from) return from;
  if (to && cursor > to) return from || to;
  return cursor;
}

export default function PlanningPage({ onNewEvent, ...props }) {
  const { enabled: workspaceEnabled } = useClinicalWorkflow();
  const { features } = useUiFeatures();
  const location = useLocation();
  const saved = location.state?.planningView;
  const [mobile, setMobile] = useState(() =>
    Boolean(window.matchMedia?.("(max-width: 700px)").matches),
  );
  useEffect(() => {
    const media = window.matchMedia?.("(max-width: 700px)");
    const changed = () => setMobile(Boolean(media?.matches));
    media?.addEventListener("change", changed);
    return () => media?.removeEventListener("change", changed);
  }, []);
  const [legacy, setLegacy] = useState(saved?.legacy ?? false);
  const calendar = useRef(null);
  const [cursor, setCursor] = useState(
    () => saved?.cursor ?? kyivCalendarDay(),
  );
  const [calendarView, setCalendarView] = useState(
    saved?.calendarView ?? (mobile ? "listWeek" : "dayGridMonth"),
  );
  const [period, setPeriod] = useState(
    () =>
      saved?.period ?? {
        from: kyivCalendarDay(-7),
        to: kyivCalendarDay(13),
      },
  );
  const [archived, setArchived] = useState(saved?.archived ?? false);
  const [activeStatuses, setActiveStatuses] = useState(
    saved?.activeStatuses ?? ["planned"],
  );
  const [archiveStatuses, setArchiveStatuses] = useState(
    saved?.archiveStatuses ?? [],
  );
  const [search, setSearch] = useState(saved?.search ?? "");
  const [psychologist, setPsychologist] = useState(
    saved?.psychologist ?? "all",
  );
  const [pagination, savePage] = useState(
    saved?.pagination ?? { key: "", page: 1 },
  );
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState(null);
  const guidance = useGuidance();
  useEffect(() => {
    window.__planningReload = (event) => {
      setRevision((value) => value + 1);
      setNotice(
        event?.id
          ? {
              id: event.id,
              date: event.date,
              status: event.status,
              is_archived: event.is_archived,
            }
          : null,
      );
      if (!event?.date) return;
      const isArchive = !!event.is_archived;
      if (isArchive) setLegacy(true);
      setArchived(isArchive);
      const changeStatuses = isArchive ? setArchiveStatuses : setActiveStatuses;
      changeStatuses((old) =>
        old.length && !old.includes(event.status)
          ? [...old, event.status]
          : old,
      );
      setCursor(event.date);
      calendar.current?.getApi().gotoDate(event.date);
      setPeriod((old) =>
        (!old.from || event.date >= old.from) &&
        (!old.to || event.date <= old.to)
          ? old
          : { from: event.date, to: event.date },
      );
    };
    return () => {
      window.__planningReload = null;
    };
  }, []);
  const calendarMoved = useCallback((date, view, range) => {
    setCursor(date);
    setCalendarView(view);
    setPeriod((old) =>
      old.from === range.from && old.to === range.to ? old : range,
    );
  }, []);
  function backToCalendar() {
    setArchived(false);
    if (!period.from || !period.to || period.from <= period.to)
      setCursor(dateInPeriod(cursor, period));
    setLegacy(false);
  }
  const [params, setParams] = useSearchParams();
  const requested = params.get("activity") || "";
  const activities = useMemo(
    () =>
      ACTIVITY_TYPES.filter((type) =>
        requested.split(",").includes(type.value),
      ).map((type) => type.value),
    [requested],
  );
  const activity = activities.join(",") || "all";
  const objectKind = params.get("object") || "";
  const groupStudy = objectKind === "group" && activities.length === GROUP_STUDY_TYPES.length
    && GROUP_STUDY_TYPES.every((type) => activities.includes(type));
  const unit = params.get("unit") || "";
  const initialActivityType =
    activities.length === 1
      ? activities[0]
      : objectKind === "group"
        ? GROUP_STUDY_TYPES.find(
            (type) => !activities.length || activities.includes(type),
          )
        : undefined;
  const autoNew = params.get("new");
  useEffect(() => {
    if (!autoNew) return;
    onNewEvent(undefined, undefined, initialActivityType, unit);
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete("new");
        return next;
      },
      { replace: true, state: location.state },
    );
  }, [autoNew, initialActivityType, onNewEvent, setParams, unit, location.state]);
  const calendarScope = params.get("area") || "";
  // Only typing is debounced. A status click with a settled search is immediate.
  const textFilters = JSON.stringify([search, unit]);
  const typing = useDebouncedSearch(textFilters, 250) !== textFilters;
  function updateFilters(changes) {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        for (const [key, value] of Object.entries(changes)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace: true, preventScrollReset: true, state: location.state },
    );
  }
  function openEvent(id, tab) {
    const planningView = {
      cursor,
      calendarView,
      period,
      legacy,
      archived,
      activeStatuses,
      archiveStatuses,
      search,
      psychologist,
      pagination,
    };
    setParams(params, {
      replace: true,
      preventScrollReset: true,
      state: { ...location.state, planningView },
    });
    props.onOpenEvent(id, tab);
  }
  const planning = {
    mobile,
    pagination,
    savePage,
    calendar,
    cursor,
    setCursor,
    calendarView,
    calendarMoved,
    period,
    setPeriod,
    archived,
    setArchived,
    search,
    setSearch,
    typing,
    psychologist,
    revision,
    statuses: archived ? archiveStatuses : activeStatuses,
    setStatuses: archived ? setArchiveStatuses : setActiveStatuses,
    objectKind,
    unit,
    calendarScope,
    activityFilter: (
      <FilterMultiSelect
        className="planning-activity-filter"
        label="Напрям роботи"
        placeholder={activities.length ? undefined : "Усі напрями"}
        data={ACTIVITY_TYPES.map((a) => ({ value: a.value, label: a.label }))}
        value={activities}
        onChange={(values) => updateFilters({ activity: values.join(","), object: groupStudy ? "" : objectKind })}
        clearLabel="Очистити напрями роботи"
      />
    ),
    secondaryFilters: (
      <PlanningFilters
        activeCount={[props.isAdmin && psychologist !== "all", objectKind && !groupStudy, unit, calendarScope].filter(Boolean).length}
        groupStudy={groupStudy}
        onToggleGroupStudy={() => updateFilters({
          activity: groupStudy ? "" : GROUP_STUDY_TYPES.join(","),
          object: groupStudy ? "" : "group",
        })}
      >
        {props.isAdmin && (
          <RespondentPicker personRole="psychologist" label="Психолог" placeholder="Усі психологи"
            required={false} hint="" value={psychologist === "all" ? "" : psychologist}
            onChange={(id) => setPsychologist(id || "all")} />
        )}
        <label className="field">
          <span className="field-label">Календар</span>
          <select
            className="select"
            aria-label="Календар"
            value={calendarScope}
            onChange={(e) => updateFilters({ area: e.target.value })}
          >
            <option value="">
              {props.isAdmin ? "У межах доступу" : "Мої заходи"}
            </option>
            <option value="unit">Підрозділ психологічної служби</option>
          </select>
        </label>
        <label className="field">
          <span className="field-label">Об’єкт</span>
          <select
            className="select"
            aria-label="Об’єкт"
            value={objectKind}
            onChange={(e) => updateFilters({ object: e.target.value })}
          >
            <option value="">Усі</option>
            <option value="group">Групове дослідження</option>
            <option value="person">Іменна участь</option>
            <option value="specialist">Отримувач-фахівець</option>
          </select>
        </label>
        <label className="field">
          <span className="field-label">Підрозділ</span>
          <input
            className="input"
            aria-label="Підрозділ"
            value={unit}
            placeholder="Назва підрозділу"
            onChange={(e) => updateFilters({ unit: e.target.value })}
          />
        </label>
      </PlanningFilters>
    ),

    ...props,
    onOpenEvent: openEvent,
    activity,
    onResetFilters() {
      updateFilters({ activity: "", object: "", unit: "", area: "" });
      setPsychologist("all");
      setSearch("");
      if (archived) setArchiveStatuses([]);
      else setActiveStatuses(["planned"]);
      savePage({ key: "", page: 1 });
    },
    onNewEvent: (date, time) =>
      onNewEvent(date, time, initialActivityType, unit),
  };
  const content = !features.calendar ? (
    <LegacyPlanningPage {...planning} />
  ) : legacy ? (
    <>
      <div className="planning-return">
        <button className="btn ghost" onClick={backToCalendar}>
          ← До календаря
        </button>
      </div>
      <LegacyPlanningPage {...planning} />
    </>
  ) : (
    <Suspense
      fallback={
        <p role="status" className="app-loading">
          Завантаження календаря…
        </p>
      }
    >
      <CalendarPlanning {...planning} onUseLegacy={() => setLegacy(true)} />
    </Suspense>
  );
  return (
    <>
      {workspaceEnabled && location.state?.trainingSearch != null && (
        <div className="planning-workspace-link">
          <Link to={{ pathname: "/planning/ppsp", search: location.state?.trainingSearch || "" }}>
            <Icon name="book" size={16} />
            Облік ППсП <Icon name="chevron" size={14} />
          </Link>
        </div>
      )}
      {notice && (
        <div className="planning-notice">
          {(guidance?.run?.confirmed["event.plan"] || guidance?.run?.confirmed["event.complete"] || guidance?.run?.confirmed["event.change"] || guidance?.run?.confirmed["recovery.save"] || guidance?.run?.confirmed["other.save"]) && (
            <GuideSlot ambient goals="event event-update screen recovery other training" number={3} record="event" recordId={notice.id}
              priority={25} enabled={["planned", "completed", "postponed", "cancelled"].includes(notice.status)} target="planning.saved"
              action={guidance?.run?.confirmed["recovery.save"] || guidance?.run?.confirmed["other.save"] ? "Уточнення збережено. Звірте запис заходу."
                : notice.status === "completed" ? "Виконання збережено. Звірте запис заходу."
                : notice.status === "postponed" || notice.status === "cancelled" ? "Зміну збережено. Звірте дату й поточний статус."
                : "Захід заплановано. Якщо його не видно у відборі, звірте дату й статус або відкрийте запис нижче."} />
          )}
          <span role="status">
            {notice.is_archived ? "Перенесено до архіву" : "Захід збережено"} ·{" "}
            {formatPlanningDate(notice.date)} ·{" "}
            {EVENT_STATUSES.find((s) => s.value === notice.status)?.label}
          </span>
          <button data-guide="planning.saved" className="text-btn" onClick={() => openEvent(notice.id)}>
            Відкрити захід
          </button>
        </div>
      )}
      {content}
    </>
  );
}

function formatDayLong(iso) {
  if (!iso) return "—";
  const d = new Date(iso + "T00:00:00");
  return [
    "неділя",
    "понеділок",
    "вівторок",
    "середа",
    "четвер",
    "п'ятниця",
    "субота",
  ][d.getDay()];
}
function dayMonthName(iso) {
  if (!iso) return "—";
  return [
    "січ",
    "лют",
    "бер",
    "кві",
    "тра",
    "чер",
    "лип",
    "сер",
    "вер",
    "жов",
    "лис",
    "гру",
  ][new Date(iso + "T00:00:00").getMonth()];
}
function relativeDay(iso) {
  if (!iso) return "—";
  const diff = Math.round(
    (Date.parse(iso) - Date.parse(kyivCalendarDay())) / 86400000,
  );
  if (diff === 0) return "сьогодні";
  if (diff === 1) return "завтра";
  if (diff === -1) return "вчора";
  return diff > 0 ? `+${diff} дн.` : `${diff} дн.`;
}

function getActivity(value) {
  return (
    ACTIVITY_TYPES.find((a) => a.value === value) || {
      code: "?",
      label: value,
      full: value,
    }
  );
}
function getCategory(value) {
  // категорії може не бути: групові заходи (тренінги ППсП) охоплюють різні категорії
  return (
    PERSONNEL_CATEGORIES.find((c) => c.value === value) || {
      short: "—",
      label: value || "—",
    }
  );
}

function ActivityChip({ value }) {
  const a = getActivity(value);
  return (
    <span className="act-chip" title={a.full}>
      {a.code}
    </span>
  );
}

function LegacyPlanningPage({
  pagination,
  savePage,
  period,
  setPeriod,
  archived,
  setArchived,
  cursor,
  revision,
  statuses,
  setStatuses,
  search,
  setSearch,
  typing,
  psychologist: psyFilter,
  onOpenEvent,
  onNewEvent,
  isAdmin,
  activity,
  objectKind,
  unit,
  calendarScope,
  secondaryFilters,
  activityFilter,
  onResetFilters,
}) {
  const { from, to } = period;
  const validRange = !from || !to || from <= to;
  const [retry, setRetry] = useState(0);
  const filterKey = JSON.stringify([
    activity,
    objectKind,
    unit,
    calendarScope,
    from,
    to,
    archived,
    psyFilter,
    statuses,
    search,
  ]);
  const page = pagination.key === filterKey ? pagination.page : 1;
  const setPage = useCallback(
    (value) =>
      savePage((old) => ({
        key: filterKey,
        page:
          typeof value === "function"
            ? value(old.key === filterKey ? old.page : 1)
            : value,
      })),
    [filterKey, savePage],
  );
  const PAGE_SIZE = 100;

  const [response, setResponse] = useState(null);
  const requestKey = useReadKey(JSON.stringify([
    filterKey,
    page,
    revision,
    retry,
    isAdmin,
  ]));
  useEffect(() => {
    if (!validRange || typing) return;
    let live = true;
    const timer = setTimeout(async () => {
      try {
        const res = await eventsApi.list({
          date__gte: from,
          date__lte: to,
          page_size: PAGE_SIZE,
          page,
          is_archived: archived,
          statuses,
          search,
          calendar_scope: calendarScope || undefined,
          object_kind: objectKind || undefined,
          unit: unit || undefined,
          ...(activity !== "all"
            ? { activity_types: activity.split(",") }
            : {}),
          ...(isAdmin && psyFilter !== "all"
            ? { psychologist_id: psyFilter }
            : {}),
        });
        if (live) {
          if (page > 1 && (page - 1) * PAGE_SIZE >= res.total)
            setPage(Math.max(1, Math.ceil(res.total / PAGE_SIZE)));
          else setResponse({ key: requestKey, isAdmin, data: res });
        }
      } catch (err) {
        if (live) setResponse({ key: requestKey, error: readErrorMessage(err) });
      }
    }, 0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [
    validRange,
    typing,
    requestKey,
    from,
    to,
    page,
    archived,
    statuses,
    search,
    calendarScope,
    objectKind,
    unit,
    activity,
    isAdmin,
    psyFilter,
    setPage,
  ]);
  const result = validRange && response?.key === requestKey ? response : null;
  const filtered = result?.data?.items || [];
  const total = result?.data?.total ?? filtered.length;
  const displayed = validRange && response?.isAdmin === isAdmin ? response?.data : null;
  const pending = validRange && !result;
  function changeStatuses(value) {
    setPage(1);
    setStatuses(value);
  }
  const todayIso = kyivCalendarDay();

  return (
    <div className="page planning-period">
      <div className="page-head">
        <div className="page-title-row">
          <h1 className="page-title">Перелік заходів за період</h1>
          <div className="page-counter">
            показано <b aria-hidden={pending || undefined}>{displayed?.items.length ?? "—"}</b> · діапазон{" "}
            <b>{formatPlanningDate(from)}</b> — <b>{formatPlanningDate(to)}</b>
          </div>
        </div>
        <div className="page-actions">
          <label className="check-row">
            <input
              type="checkbox"
              checked={archived}
              onChange={(e) => {
                setArchived(e.target.checked);
                setPage(1);
              }}
            />{" "}
            Архів
          </label>
<GuideSlot ambient goals="event-update" action="Знайдіть захід за датою або назвою та відкрийте його." />
          <GuideSlot goals="work" number={3} action="Перевірте період у полях «Від» і «До». Відкрийте рядок потрібного заходу." />
          <GuideSlot goals="event screen recovery other" target="planning.new"
      action="Натисніть «Новий захід»." expected="Відкриється форма заходу." />
                    <button data-guide="planning.new"
            className="btn primary"
            onClick={() =>
              onNewEvent(validRange ? dateInPeriod(cursor, period) : cursor)
            }
          >
            ＋ Новий захід
          </button>
        </div>
      </div>

      <section className="planning-filters" aria-label="Фільтри заходів">
        <div className="planning-primary-filters">
          {activityFilter}
          <div className="filter-date-range" role="group" aria-label="Період">
            <div className="field">
              <label className="field-label" htmlFor="planning-from">
                Від
              </label>
              <DateField
                id="planning-from"
                value={from}
                onChange={(v) => {
                  setPeriod((range) => ({ ...range, from: v }));
                  setPage(1);
                }}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="planning-to">
                До
              </label>
              <DateField
                id="planning-to"
                value={to}
                onChange={(v) => {
                  setPeriod((range) => ({ ...range, to: v }));
                  setPage(1);
                }}
              />
            </div>
          </div>

          <label className="field grow">
            <span className="field-label">Пошук</span>
            <input
              className="input"
              placeholder="Зміст, підрозділ або респондент"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </label>
          <button className="btn ghost" onClick={onResetFilters}>Скинути</button>
        </div>

        {secondaryFilters}
        <PlanningStatuses statuses={statuses} setStatuses={changeStatuses} counts={displayed?.status_counts} updating={pending} />
      </section>

      <StableResults label="Перелік заходів" holdScroll className="page-body" scope={isAdmin} typing={typing} keepRows={displayed?.items.length} pending={pending}>
        {!validRange ? (
          <p role="alert" className="ef-error">
            Дата завершення має бути не раніше за початок періоду.
          </p>
        ) : result?.error ? (
          <p role="alert" className="ef-error">
            {result.error}{" "}
            <button data-results-nav className="text-btn" onClick={() => setRetry((n) => n + 1)}>
              Повторити
            </button>
          </p>
        ) : !result ? (
          <FilterLoading typing={typing} empty={response?.data?.total === 0 && <PlanningEmpty statuses={statuses} />}>
            Завантаження заходів…
          </FilterLoading>
        ) : filtered.length === 0 ? (
          <PlanningEmpty statuses={statuses} onShowAll={() => changeStatuses([])} />
        ) : (
          <AgendaView
            events={filtered}
            onOpenEvent={onOpenEvent}
            todayIso={todayIso}
            isAdmin={isAdmin}
          />
        )}
        {(page > 1 || total > PAGE_SIZE) && (
          <div className="care-actions">
            <button
              data-results-nav className="btn ghost"
              disabled={page <= 1}
              onClick={() => setPage((v) => v - 1)}
            >
              Попередня
            </button>
            <span>
              Сторінка {page} з {Math.ceil(total / PAGE_SIZE) || 1}
            </span>
            <button
              data-results-nav className="btn ghost"
              disabled={page * PAGE_SIZE >= total}
              onClick={() => setPage((v) => v + 1)}
            >
              Наступна
            </button>
          </div>
        )}
      </StableResults>
    </div>
  );
}

// ── AGENDA ──
function AgendaView({ events, onOpenEvent, todayIso, isAdmin }) {
  const byDate = useMemo(() => {
    const map = new Map();
    events.forEach((ev) => {
      if (!map.has(ev.date)) map.set(ev.date, []);
      map.get(ev.date).push(ev);
    });
    Array.from(map.values()).forEach((list) =>
      list.sort((a, b) =>
        (a.start_time || "").localeCompare(b.start_time || ""),
      ),
    );
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [events]);

  return (
    <div className="agenda">
      {byDate.map(([date, list]) => {
        const isToday = date === todayIso;
        const d = new Date(date + "T00:00:00");
        const planned = list.filter((e) => e.status === "planned").length;
        const done = list.filter((e) => e.status === "completed").length;
        const late = list.filter((e) => e.status === "overdue").length;
        const ctrl = list.filter((e) => e.is_controlled).length;
        return (
          <div key={date} className="agenda-day">
            <div className={"agenda-day-head" + (isToday ? " is-today" : "")}>
              <div>
                <span className="date-num">
                  {String(d.getDate()).padStart(2, "0")}
                </span>
                <span className="date-mo">{dayMonthName(date)}</span>
              </div>
              <div className="date-meta">
                <span className="day-name">{formatDayLong(date)}</span>
                <span className="day-rel">· {relativeDay(date)}</span>
              </div>
              <div className="day-stats">
                <span>{list.length} всього</span>
                {planned > 0 && (
                  <span className="planned">{planned} план.</span>
                )}
                {done > 0 && <span className="done">{done} викон.</span>}
                {late > 0 && <span className="late">{late} простр.</span>}
                {ctrl > 0 && (
                  <span style={{ color: "var(--st-overdue)" }}>
                    ● {ctrl} контр.
                  </span>
                )}
              </div>
            </div>
            {list.map((ev) => {
              const cat = getCategory(ev.personnel_category);
              const psyName = ev.assignees?.length
                ? ev.assignees
                    .map(
                      (a) =>
                        [
                          a.user.last_name,
                          a.user.first_name ? a.user.first_name[0] + "." : null,
                        ]
                          .filter(Boolean)
                          .join(" ") || a.user.username,
                    )
                    .join(", ")
                : ev.psychologist
                  ? [
                      ev.psychologist.last_name,
                      ev.psychologist.first_name
                        ? ev.psychologist.first_name[0] + "."
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" ") || ev.psychologist.username
                  : null;
              return (
                <button
                  type="button"
                  key={ev.id}
                  className={
                    "agenda-event" + (ev.is_controlled ? " is-controlled" : "")
                  }
                  onClick={() => onOpenEvent(ev.id)}
                >
                  <div className="ag-time">
                    <span>
                      {ev.start_time ? ev.start_time.slice(0, 5) : "—"}
                    </span>
                    {ev.end_time && (
                      <span className="end">– {ev.end_time.slice(0, 5)}</span>
                    )}
                  </div>
                  <ActivityChip value={ev.activity_type} />
                  <div className="ag-main">
                    <div className="ttl">{ev.content || additionalLabel(ev) || "—"}</div>
                    <div className="meta">
                      {ev.content && additionalLabel(ev) && <span>{additionalLabel(ev)}</span>}
                      <span>{ev.target_unit || ev.respondent_name || ""}</span>
                      {ev.is_controlled && (
                        <span className="ctr">КОНТРОЛЬНИЙ</span>
                      )}
                    </div>
                  </div>
                  <div className="ag-cat">
                    {cat.short} · {String(cat.label || "—").split(" ")[0]}
                  </div>
                  <div className="ag-cnt">
                    {ev.status === "completed" ? (
                      <>
                        <span className="actual">{ev.actual_count ?? "—"}</span>{" "}
                        / {ev.planned_count ?? "—"}
                      </>
                    ) : (
                      <>
                        <span className="planned-lbl">план</span>{" "}
                        {ev.planned_count ?? "—"}
                      </>
                    )}
                  </div>
                  <StatusBadge status={ev.status} />
                  {isAdmin && psyName && (
                    <div
                      style={{
                        fontFamily: "var(--mono)",
                        fontSize: 10,
                        color: "var(--text-faint)",
                      }}
                    >
                      {psyName}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
