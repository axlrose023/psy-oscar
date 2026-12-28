import { useReadKey } from "../hooks/useListView.js";
import { readErrorMessage } from "../lib/request-errors.js";
import FilterLoading from "../components/FilterLoading.jsx";
import { GuideSlot } from "../help/Guidance.jsx";
import StableResults from "../components/StableResults.jsx";
import { PlanningEmpty, PlanningStatuses } from "../components/PlanningFilters.jsx";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/react/daygrid";
import timeGridPlugin from "@fullcalendar/react/timegrid";
import listPlugin from "@fullcalendar/react/list";
import interactionPlugin from "@fullcalendar/react/interaction";
import themePlugin from "@fullcalendar/react/themes/classic";
import ukLocale from "@fullcalendar/react/locales/uk";
import "@fullcalendar/react/skeleton.css";
import "@fullcalendar/react/themes/classic/theme.css";
import "@fullcalendar/react/themes/classic/palette.css";
import { events as eventsApi } from "../api/index.js";
import { ACTIVITY_TYPES } from "../data.js";
import {
  calendarEvent,
  eventTimeRange,
  inclusiveRangeEnd,
  loadCalendarEvents,
} from "../lib/planning-calendar.js";
import DateField from "../components/DateField.jsx";

function lockEvent(node, locked) {
  node.toggleAttribute("inert", locked);
  if (locked) node.setAttribute("aria-hidden", "true");
  else node.removeAttribute("aria-hidden");
}

const noEvents = [];
const plugins = [
  themePlugin,
  dayGridPlugin,
  timeGridPlugin,
  listPlugin,
  interactionPlugin,
];
const mobileViews = {
  listWeek: { titleFormat: { day: "numeric", month: "short", year: "numeric" } },
  timeGridWeek: { dayHeaderFormat: { day: "numeric", weekday: "short" } },
};
export default function CalendarPlanning({
  mobile,
  calendar,
  calendarView,
  cursor,
  setCursor,
  calendarMoved,
  statuses,
  setStatuses,
  revision,
  search,
  setSearch,
  typing,
  psychologist,
  onOpenEvent,
  onNewEvent,
  onUseLegacy,
  isAdmin,
  activity,
  objectKind,
  unit,
  calendarScope,
  secondaryFilters,
  activityFilter,
  onResetFilters,
}) {
  const [range, setRange] = useState(null);
  const [typedDate, setTypedDate] = useState(null);
  const jump = typedDate?.anchor === cursor ? typedDate.value : cursor;
  const [loaded, setLoaded] = useState(null),
    [retry, setRetry] = useState(0);
  const queryKey = useReadKey(JSON.stringify([
    range?.from,
    range?.to,
    activity,
    psychologist,
    objectKind,
    unit,
    calendarScope,
    statuses,
    search,
    isAdmin,
    retry,
    revision,
  ]));
  useEffect(() => {
    if (!range || typing) return;
    let active = true;
    const timer = setTimeout(() => {
      let counts = {};
      loadCalendarEvents(
        async (params) => {
          if (!active) throw new Error("Запит змінено");
          const r = await eventsApi.list(params);
          if (params.page === 1) counts = r.status_counts || {};
          return r;
        },
        {
          date__gte: range.from,
          date__lte: range.to,
          is_archived: false,
          statuses,
          search,
          calendar_scope: calendarScope || undefined,
          unit: unit || undefined,
          object_kind: objectKind || undefined,
          ...(activity !== "all"
            ? { activity_types: activity.split(",") }
            : {}),
          ...(isAdmin && psychologist !== "all"
            ? { psychologist_id: psychologist }
            : {}),
        },
      )
        .then((items) => {
          if (active) setLoaded({ key: queryKey, range, isAdmin, items, counts });
        })
        .catch((e) => {
          if (active) setLoaded({ key: queryKey, error: readErrorMessage(e) });
        });
    }, 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    range,
    typing,
    activity,
    psychologist,
    isAdmin,
    queryKey,
    objectKind,
    unit,
    calendarScope,
    statuses,
    search,
  ]);
  const pending = loaded?.key !== queryKey;
  const error = !pending && loaded.error;
  // Keep the calendar instance and its navigation mounted. Only reuse events
  // within the same visible range and permission scope.
  const displayed = loaded?.range === range && loaded?.isAdmin === isAdmin ? loaded : null;
  const filtered = displayed?.items || noEvents;
  const updating = pending && filtered.length > 0;
  // FullCalendar owns both the toolbar and event links. Only the latter
  // belong to the previous result, including links mounted by a popover.
  const eventNodes = useRef(new Set());
  useLayoutEffect(() => {
    for (const node of eventNodes.current) lockEvent(node, updating);
  }, [updating]);
  const calendarEvents = useMemo(
    () =>
      filtered.map((event) =>
        calendarEvent(
          event,
          ACTIVITY_TYPES.find((a) => a.value === event.activity_type)?.label ||
            event.activity_type,
        ),
      ),
    [filtered],
  );
  const datesSet = useCallback(
    (info) => {
      const date = info.view.calendar.formatIso(
        info.view.calendar.getDate(),
        true,
      );
      setTypedDate(null);
      const next = {
        from: info.startStr.slice(0, 10),
        to: inclusiveRangeEnd(info.endStr),
      };
      calendarMoved(date, info.view.type, next);
      setRange((old) =>
        old?.from === next.from && old?.to === next.to ? old : next,
      );
    },
    [calendarMoved],
  );
  return (
    <div className="list-page calendar-planning">
      <div className="list-toolbar">
        <div>
          <h1 className="list-h1">Календар заходів</h1>
          <p className="hint">
            Час заходів — за Києвом. Події без часу показані як заходи на весь
            день.
          </p>
        </div>
        <div className="toolbar-actions">
          <button data-guide="day.calendar" className="btn ghost" onClick={onUseLegacy}>
            Перелік за період
          </button>
          <GuideSlot ambient goals="event-update" action="Знайдіть захід за датою або назвою та відкрийте його." />
          <GuideSlot goals="work" number={3} target="day.calendar"
            action={filtered.length ? "Звірте показаний період або відкрийте рядок події." : "Змініть період або перевірте фільтри календаря."} />
          <GuideSlot goals="event screen recovery other" target="planning.new"
      action="Натисніть «Новий захід»." expected="Відкриється форма заходу." />
          <button data-guide="planning.new" className="btn primary" onClick={() => onNewEvent(cursor)}>
            ＋ Новий захід
          </button>
        </div>
      </div>
      <section className="planning-filters" aria-label="Фільтри заходів">
        <div className="planning-primary-filters">
          {activityFilter}
          <div className="field">
            <label className="field-label" htmlFor="planning-jump">
              Перейти до дати
            </label>
            <div className="calendar-jump">
              <DateField
                id="planning-jump"
                value={jump}
                onChange={(value) => setTypedDate({ anchor: cursor, value })}
              />
              <button
                className="btn ghost small"
                disabled={!jump || !range}
                onClick={() => {
                  calendar.current?.getApi().gotoDate(jump);
                  setCursor(jump);
                }}
              >
                Перейти
              </button>
            </div>
          </div>

          <label className="field grow">
            <span className="field-label">Пошук у періоді</span>
            <input
              className="input"
              value={search}
              placeholder="Зміст, підрозділ або респондент"
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <button className="btn ghost" onClick={onResetFilters}>
            Скинути
          </button>
        </div>
        {secondaryFilters}
        <PlanningStatuses statuses={statuses} setStatuses={setStatuses} counts={displayed?.counts} updating={pending} />
      </section>
      <StableResults label="Стан завантаження календаря" pending={pending} className="calendar-load-status calendar-message" scope={JSON.stringify([isAdmin, range])} typing={typing} keepRows={filtered.length}>
      {pending ? (
        <FilterLoading typing={typing} empty={displayed?.items.length === 0 && <PlanningEmpty statuses={statuses} />}>
          Завантаження всіх заходів видимого періоду…
        </FilterLoading>
      ) : !error && !filtered.length ? (
        <PlanningEmpty statuses={statuses} onShowAll={() => setStatuses([])} />
      ) : <div role="status">
        {error ? "Період не завантажено" : `Заходів за вибраними умовами · ${filtered.length}`}
      </div>}
      {error && (
        <p className="ef-error" role="alert">
          {error}{" "}
          <button data-results-nav className="text-btn" onClick={() => setRetry((n) => n + 1)}>
            Повторити
          </button>
        </p>
      )}
      </StableResults>
      <StableResults className="ready-calendar" holdScroll pending={pending}>
        {mobile && (
          <label className="field calendar-mobile-view">
            <span className="field-label">Вигляд календаря</span>
            <select
              className="select"
              aria-label="Вигляд календаря"
              value={calendarView}
              onChange={(e) =>
                calendar.current?.getApi().changeView(e.target.value)
              }
            >
              <option value="dayGridMonth">Місяць</option>
              <option value="timeGridWeek">Тиждень</option>
              <option value="timeGridDay">День</option>
              <option value="listWeek">Список</option>
            </select>
          </label>
        )}
        <p className="hint calendar-help">
          Натисніть захід, щоб відкрити картку. Натисніть вільний день або час, щоб запланувати захід.
        </p>
        <FullCalendar
          ref={calendar}
          plugins={plugins}
          locale={ukLocale}
          timeZone="Europe/Kyiv"
          initialView={calendarView}
          initialDate={cursor}
          headerToolbar={{
            start: "prev,next today",
            center: "title",
            end: mobile ? "" : "dayGridMonth,timeGridWeek,timeGridDay,listWeek",
          }}
          firstDay={1}
          height={
            mobile
              ? calendarView.startsWith("timeGrid")
                ? "65dvh"
                : "auto"
              : 680
          }
          views={mobile ? mobileViews : undefined}
          fixedWeekCount={false}
          dayMaxEvents={3}
          nowIndicator
          editable={false}
          selectable={false}
          eventInteractive
          events={calendarEvents}
          eventContent={({ event, timeText, view }) => (
            <span className={`planning-event-content${view.type === "dayGridMonth" ? " is-month" : ""}`}>
              <span className="planning-event-title">
                {view.type.startsWith("list") ? (
                  <strong>
                    {eventTimeRange(event.extendedProps.source.start_time, event.extendedProps.source.end_time)}{" "}
                  </strong>
                ) : timeText && <strong>{timeText} </strong>}
                {event.title}
              </span>
              <small className="planning-event-status">{event.extendedProps.status}</small>
            </span>
          )}
          datesSet={datesSet}
          eventClick={(info) => !pending && onOpenEvent(info.event.id)}
          dateClick={(info) => !updating &&
            onNewEvent(
              info.dateStr.slice(0, 10),
              info.allDay ? "" : info.dateStr.slice(11, 16),
            )
          }
          eventWillUnmount={({ el }) => { eventNodes.current.delete(el); }}
          eventDidMount={(info) => {
            eventNodes.current.add(info.el);
            lockEvent(info.el, updating);
            const source = info.event.extendedProps.source;
            info.el.title = [
              info.event.title,
              info.event.extendedProps.status,
              eventTimeRange(source?.start_time, source?.end_time),
            ]
              .filter(Boolean)
              .join("\n");
          }}
          slotMinTime="00:00:00"
          slotMaxTime="24:00:00"
          scrollTime="08:00:00"
          eventTimeFormat={{
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          }}
        />
      </StableResults>
    </div>
  );
}
