import RespondentPicker from "../components/RespondentPicker.jsx";
import PlanningFilters from "../components/PlanningFilters.jsx";
import { useCallback, useEffect, useMemo, useState } from "react";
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
  EVENT_STATUSES,
  inclusiveRangeEnd,
  loadCalendarEvents,
} from "../lib/planning-calendar.js";
import DateField from "../components/DateField.jsx";

const plugins = [
  themePlugin,
  dayGridPlugin,
  timeGridPlugin,
  listPlugin,
  interactionPlugin,
];
const mobileViews = {
  timeGridWeek: { dayHeaderFormat: { day: "numeric", weekday: "short" } },
};
export default function CalendarPlanning({
  title = "Планування заходів",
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
  psychologist,
  setPsychologist,
  onOpenEvent,
  onNewEvent,
  onUseLegacy,
  isAdmin,
  activity,
  objectKind,
  unit,
  calendarScope,
  subjectFilters,
  activityFilter,
  onActivityChange,
}) {
  const [range, setRange] = useState(null);
  const [typedDate, setTypedDate] = useState(null);
  const jump = typedDate?.anchor === cursor ? typedDate.value : cursor;
  const [loaded, setLoaded] = useState(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(true),
    [retry, setRetry] = useState(0);
  const queryKey = JSON.stringify([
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
  ]);
  useEffect(() => {
    if (!range) return;
    let active = true;
    const timer = setTimeout(() => {
      setBusy(true);
      setError("");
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
          if (active) setLoaded({ key: queryKey, items, counts });
        })
        .catch((e) => {
          if (active) {
            setError(e.message);
            setLoaded(null);
          }
        })
        .finally(() => {
          if (active) setBusy(false);
        });
    }, search || unit ? 250 : 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    range,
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
  const items = loaded?.key === queryKey ? loaded.items : [];
  const filtered = items;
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
          <h1 className="list-h1">{title}</h1>
          <p className="hint">
            Час заходів — за Києвом. Події без часу показані як заходи на весь
            день.
          </p>
        </div>
        <div className="toolbar-actions">
          <button className="btn ghost" onClick={onUseLegacy}>
            Перелік за період
          </button>
          <button className="btn primary" onClick={() => onNewEvent(cursor)}>
            ＋ Новий захід
          </button>
        </div>
      </div>
      <section className="planning-filters" aria-label="Фільтри заходів">
        <div className="planning-primary-filters">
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
          <button
            className="btn ghost"
            onClick={() => {
              setSearch("");
              onActivityChange("all", true);
              setPsychologist("all");
              setStatuses(["planned"]);
            }}
          >
            Скинути
          </button>
        </div>
        <PlanningFilters activeCount={[activity !== "all", isAdmin && psychologist !== "all", objectKind, unit, calendarScope].filter(Boolean).length}>
          {activityFilter}
          {isAdmin && (
            <RespondentPicker personRole="psychologist" label="Психолог" placeholder="Усі психологи"
              required={false} hint="" value={psychologist === "all" ? "" : psychologist}
              onChange={(id) => setPsychologist(id || "all")} />
          )}
          {subjectFilters}
        </PlanningFilters>
        <div className="statusbar-pills">
          <span className="lbl">Статус</span>
          {EVENT_STATUSES.map((s) => (
            <button
              key={s.value}
              className={`pill ${statuses.includes(s.value) ? "on" : ""}`}
              aria-pressed={statuses.includes(s.value)}
              onClick={() =>
                setStatuses((old) =>
                  old.includes(s.value)
                    ? old.filter((v) => v !== s.value)
                    : [...old, s.value],
                )
              }
            >
              <span className="dot" style={{ background: s.color }} />
              {s.label}
              <span className="cnt">{loaded?.counts?.[s.value] ?? 0}</span>
            </button>
          ))}
        </div>
      </section>
      <div className="calendar-load-status" role="status">
        {busy || (!error && loaded?.key !== queryKey)
          ? "Завантаження всіх заходів видимого періоду…"
          : error
            ? "Період не завантажено"
            : `Заходів за вибраними умовами · ${filtered.length}`}
      </div>
      {error && (
        <p className="ef-error" role="alert">
          {error}{" "}
          <button className="text-btn" onClick={() => setRetry((n) => n + 1)}>
            Повторити
          </button>
        </p>
      )}
      <div className="ready-calendar">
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
                {timeText && !view.type.startsWith("list") && <strong>{timeText} </strong>}
                {event.title}
              </span>
              <small className="planning-event-status">{event.extendedProps.status}</small>
            </span>
          )}
          datesSet={datesSet}
          eventClick={(info) => onOpenEvent(info.event.id)}
          dateClick={(info) =>
            onNewEvent(
              info.dateStr.slice(0, 10),
              info.allDay ? "" : info.dateStr.slice(11, 16),
            )
          }
          eventDidMount={(info) => {
            const source = info.event.extendedProps.source;
            info.el.title = [
              info.event.title,
              info.event.extendedProps.status,
              source?.start_time
                ? `${source.start_time.slice(0, 5)}${source.end_time ? "–" + source.end_time.slice(0, 5) : ""}`
                : "Без заданого часу",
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
      </div>
    </div>
  );
}
