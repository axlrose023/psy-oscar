import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { events as eventsApi, users } from "../api/index.js";
import { ACTIVITY_TYPES } from "../data.js";
import { calendarDate } from "../lib/dates.js";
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
const initialView = () =>
  window.matchMedia?.("(max-width: 700px)").matches
    ? "listWeek"
    : "dayGridMonth";
export default function CalendarPlanning({
  onOpenEvent,
  onNewEvent,
  onUseLegacy,
  isAdmin,
  activity,
  onActivityChange,
}) {
  const ref = useRef(null);
  const [range, setRange] = useState(null);
  const [mobile, setMobile] = useState(() =>
    Boolean(window.matchMedia?.("(max-width: 700px)").matches),
  );
  const [view, setView] = useState(initialView);
  useEffect(() => {
    const media = window.matchMedia?.("(max-width: 700px)");
    const changed = () => setMobile(Boolean(media?.matches));
    media?.addEventListener("change", changed);
    return () => media?.removeEventListener("change", changed);
  }, []);
  const [jump, setJump] = useState(calendarDate());
  const [psychologist, setPsychologist] = useState("all"),
    [people, setPeople] = useState([]);
  const [statuses, setStatuses] = useState(["planned"]),
    [search, setSearch] = useState("");
  const [loaded, setLoaded] = useState(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(true),
    [retry, setRetry] = useState(0);
  const queryKey = JSON.stringify([
    range?.from,
    range?.to,
    activity,
    psychologist,
    isAdmin,
    retry,
  ]);
  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    users
      .list({ role: "psychologist", page_size: 100 })
      .then((r) => {
        if (active) setPeople(r.items || []);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isAdmin]);
  useEffect(() => {
    if (!range) return;
    let active = true;
    const timer = setTimeout(() => {
      setBusy(true);
      setError("");
      loadCalendarEvents(eventsApi.list, {
        date__gte: range.from,
        date__lte: range.to,
        is_archived: false,
        ...(activity !== "all" ? { activity_type: activity } : {}),
        ...(isAdmin && psychologist !== "all"
          ? { psychologist_id: psychologist }
          : {}),
      })
        .then((items) => {
          if (active) setLoaded({ key: queryKey, items });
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
    }, 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [range, activity, psychologist, isAdmin, queryKey]);
  useEffect(() => {
    window.__planningReload = (event) => {
      if (event?.status === "postponed" && !event.is_archived) {
        ref.current?.getApi().gotoDate(event.date);
        setJump(event.date);
        setStatuses((previous) =>
          previous.length && !previous.includes("postponed")
            ? [...previous, "postponed"]
            : previous,
        );
      }
      setRetry((n) => n + 1);
    };
    return () => {
      window.__planningReload = null;
    };
  }, []);
  const items = loaded?.key === queryKey ? loaded.items : [];
  const filtered = items.filter(
    (event) =>
      (!statuses.length || statuses.includes(event.status)) &&
      (!search ||
        [event.content, event.target_unit, event.respondent_name]
          .filter(Boolean)
          .join(" ")
          .toLocaleLowerCase()
          .includes(search.toLocaleLowerCase())),
  );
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
  const datesSet = useCallback((info) => {
    setView(info.view.type);
    const next = {
      from: info.startStr.slice(0, 10),
      to: inclusiveRangeEnd(info.endStr),
    };
    setRange((old) =>
      old?.from === next.from && old?.to === next.to ? old : next,
    );
  }, []);
  return (
    <div className="list-page calendar-planning">
      <div className="list-toolbar">
        <div>
          <h1 className="list-h1">Планування заходів</h1>
          <p className="hint">
            Час заходів — за Києвом. Події без часу показані як заходи на весь
            день.
          </p>
        </div>
        <div className="toolbar-actions">
          <button className="btn ghost" onClick={onUseLegacy}>
            Перелік за період
          </button>
          <button className="btn primary" onClick={() => onNewEvent()}>
            ＋ Новий захід
          </button>
        </div>
      </div>
      <details className="calendar-filter-group" open={!mobile}>
        <summary>
          Фільтри ·{" "}
          {statuses.length
            ? statuses
                .map((id) => EVENT_STATUSES.find((s) => s.value === id)?.label)
                .join(", ")
            : "Усі статуси"}
        </summary>
        <div className="filterbar ready-filterbar">
          <label className="field">
            <span className="field-label">Перейти до дати</span>
            <div className="calendar-jump">
              <DateField value={jump} onChange={setJump} />
              <button
                className="btn ghost small"
                disabled={!jump}
                onClick={() => ref.current?.getApi().gotoDate(jump)}
              >
                Перейти
              </button>
            </div>
          </label>
          <label className="field">
            <span className="field-label">Вид заходу</span>
            <select
              className="select"
              value={activity}
              onChange={(e) => onActivityChange(e.target.value)}
            >
              <option value="all">Усі види</option>
              {ACTIVITY_TYPES.map((a) => (
                <option key={a.value} value={a.value}>
                  {a.label}
                </option>
              ))}
            </select>
          </label>
          {isAdmin && (
            <label className="field">
              <span className="field-label">Психолог</span>
              <select
                className="select"
                value={psychologist}
                onChange={(e) => setPsychologist(e.target.value)}
              >
                <option value="all">Усі психологи</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {[p.last_name, p.first_name].filter(Boolean).join(" ") ||
                      p.username}
                  </option>
                ))}
              </select>
            </label>
          )}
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
              onActivityChange("all");
              setPsychologist("all");
              setStatuses(["planned"]);
            }}
          >
            Скинути
          </button>
        </div>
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
              <span className="cnt">
                {items.filter((e) => e.status === s.value).length}
              </span>
            </button>
          ))}
        </div>
      </details>
      <div className="calendar-load-status" role="status">
        {busy || (!error && loaded?.key !== queryKey)
          ? "Завантаження всіх заходів видимого періоду…"
          : error
            ? "Період не завантажено"
            : `Показано ${filtered.length} із ${items.length} заходів періоду`}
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
              value={view}
              onChange={(e) => ref.current?.getApi().changeView(e.target.value)}
            >
              <option value="dayGridMonth">Місяць</option>
              <option value="timeGridWeek">Тиждень</option>
              <option value="timeGridDay">День</option>
              <option value="listWeek">Список</option>
            </select>
          </label>
        )}
        <FullCalendar
          ref={ref}
          plugins={plugins}
          locale={ukLocale}
          timeZone="Europe/Kyiv"
          initialView={initialView()}
          initialDate={calendarDate()}
          headerToolbar={{
            start: "prev,next today",
            center: "title",
            end: mobile ? "" : "dayGridMonth,timeGridWeek,timeGridDay,listWeek",
          }}
          firstDay={1}
          height={mobile ? "auto" : 680}
          fixedWeekCount={false}
          dayMaxEvents={3}
          nowIndicator
          editable={false}
          selectable={false}
          eventInteractive
          events={calendarEvents}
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
      <p className="hint calendar-help">
        Натисніть захід, щоб відкрити його картку, або вільний день/час, щоб
        створити новий. Зміна дат виконується у формі заходу.
      </p>
    </div>
  );
}
