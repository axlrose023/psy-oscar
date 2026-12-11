import { lazy, Suspense, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useUiFeatures } from "../lib/ui-features.js";
import { dateError, formatDate, parseDateInput } from "../lib/date-input.js";
import { calendarDate } from "../lib/dates.js";

const ReadyCalendar = lazy(() => import("./ReadyDateField.jsx"));
const WEEKDAYS = ["пн", "вт", "ср", "чт", "пт", "сб", "нд"];
const MONTHS = [
  "січень",
  "лютий",
  "березень",
  "квітень",
  "травень",
  "червень",
  "липень",
  "серпень",
  "вересень",
  "жовтень",
  "листопад",
  "грудень",
];

function monthGrid(view) {
  const first = new Date(view.getFullYear(), view.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7; // тиждень починається з понеділка
  const start = new Date(first);
  start.setDate(first.getDate() - offset);
  return Array.from({ length: 42 }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    return d;
  });
}

function LegacyCalendar({ value, min, max, todayIso, initialDate, onSelect }) {
  const [view, setView] = useState(() => new Date(initialDate + "T12:00:00"));
  const days = monthGrid(view);
  return (
    <>
      <div className="dfp-head">
        <button
          type="button"
          className="dfp-nav"
          aria-label="Попередній місяць"
          onClick={() =>
            setView(new Date(view.getFullYear(), view.getMonth() - 1, 1))
          }
        >
          ‹
        </button>
        <span className="dfp-title">
          {MONTHS[view.getMonth()]} {view.getFullYear()}
        </span>
        <button
          type="button"
          className="dfp-nav"
          aria-label="Наступний місяць"
          onClick={() =>
            setView(new Date(view.getFullYear(), view.getMonth() + 1, 1))
          }
        >
          ›
        </button>
      </div>

      <div className="dfp-week">
        {WEEKDAYS.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>

      <div className="dfp-grid">
        {days.map((d) => {
          const iso = calendarDate(d);
          const outside = d.getMonth() !== view.getMonth();
          const weekend = d.getDay() === 0 || d.getDay() === 6;
          const blocked = (min && iso < min) || (max && iso > max);
          return (
            <button
              key={iso}
              type="button"
              disabled={blocked}
              className={
                "dfp-day" +
                (outside ? " outside" : "") +
                (weekend ? " weekend" : "") +
                (iso === todayIso ? " today" : "") +
                (value && iso === value ? " on" : "")
              }
              aria-label={formatDate(iso)}
              aria-pressed={iso === value}
              onClick={() => onSelect(iso)}
            >
              {d.getDate()}
            </button>
          );
        })}
      </div>
    </>
  );
}

export default function DateField({
  value, defaultValue = "", onChange, name, min, max, required, disabled, readOnly, inputRef,
  placeholder = "дд.мм.рррр", ...inputProps
}) {
  const { features } = useUiFeatures();
  const [stored, setStored] = useState(defaultValue);
  const iso = (value === undefined ? stored : value) || "";
  const [draft, setDraft] = useState(null);
  const [showError, setShowError] = useState(false);
  const [open, setOpen] = useState(false);
  const wrap = useRef(null), localInput = useRef(null), pop = useRef(null);
  const input = inputRef || localInput;
  const errorId = useId(), calendarId = useId();
  const editing = draft?.base === iso;
  const text = editing ? draft.text : formatDate(iso);
  const parsed = text ? parseDateInput(text) : "";
  const error = dateError(text, parsed, min, max, required);
  const today = calendarDate();
  const enabled = !readOnly && !disabled;
  const initialDate = iso || (min && min > today ? min : max && max < today ? max : today);

  useLayoutEffect(() => {
    input.current.setCustomValidity(error);
  }, [error, input]);
  useEffect(() => {
    const form = input.current.form;
    function reset() {
      setStored(defaultValue);
      setDraft(null);
      setShowError(false);
      setOpen(false);
    }
    form?.addEventListener("reset", reset);
    return () => form?.removeEventListener("reset", reset);
  }, [defaultValue, input]);

  useLayoutEffect(() => {
    if (!open || !enabled) return;
    const owner = wrap.current, dropdown = pop.current;
    function place() {
      const field = input.current.getBoundingClientRect();
      const bounds = dropdown.getBoundingClientRect();
      const start = Math.min(field.left, window.innerWidth - bounds.width - 8);
      dropdown.style.left = Math.max(8, start) - owner.getBoundingClientRect().left + "px";
      const aboveSpace = field.top - 8;
      const belowSpace = window.innerHeight - field.bottom - 8;
      const above = dropdown.scrollHeight > belowSpace && aboveSpace > belowSpace;
      dropdown.style.maxHeight = Math.max(0, above ? aboveSpace : belowSpace) + "px";
      dropdown.style.top = above ? "auto" : "calc(100% + 4px)";
      dropdown.style.bottom = above ? "calc(100% + 4px)" : "auto";
    }
    function outside(e) {
      if (!owner.contains(e.target)) setOpen(false);
    }
    place();
    const observer = window.ResizeObserver && new ResizeObserver(place);
    observer?.observe(dropdown);
    window.addEventListener("resize", place);
    document.addEventListener("scroll", place, true);
    document.addEventListener("pointerdown", outside);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
      document.removeEventListener("pointerdown", outside);
    };
  }, [open, enabled, input]);

  function commit(next) {
    setDraft(null);
    setShowError(false);
    if (value === undefined) setStored(next);
    if (next !== iso) onChange?.(next);
  }
  function finishTyping() {
    if (!editing) return;
    if (error && text) setShowError(true);
    else commit(parsed || "");
  }
  function choose(next) {
    commit(next);
    setOpen(false);
    input.current.focus();
  }
  const Calendar = features.components ? ReadyCalendar : LegacyCalendar;
  return (
    <div className={"datefield" + (features.components ? " ready-date-field" : "")}
      ref={wrap} data-calendar-open={open && enabled}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
          input.current.focus();
        }
      }}>
      <input {...inputProps} className="input datefield-input" ref={input}
        value={text} placeholder={placeholder} autoComplete="off" inputMode="numeric"
        disabled={disabled} readOnly={readOnly} required={required}
        aria-invalid={(showError && !!error) || inputProps["aria-invalid"]}
        aria-describedby={[inputProps["aria-describedby"], showError && error && errorId].filter(Boolean).join(" ") || undefined}
        onInvalid={() => setShowError(true)}
        onClick={() => enabled && setOpen(true)}
        onBlur={finishTyping}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (editing || open)) {
            e.preventDefault();
            finishTyping();
            setOpen(false);
          }
        }}
        onChange={(e) => {
          const next = e.target.value;
          const day = parseDateInput(next);
          if (!next || (day && next.replace(/\D/g, "").length === 8 && !dateError(next, day, min, max))) {
            commit(day || "");
          } else {
            setDraft({ text: next, base: iso });
          }
        }}
      />
      {name && <input type="hidden" name={name} value={iso} disabled={disabled} />}
      <button type="button" className="datefield-btn" disabled={!enabled}
        aria-expanded={open && enabled} aria-controls={open ? calendarId : undefined}
        aria-label="Відкрити календар" onClick={() => setOpen(v => !v)} />
      {showError && error && <small className="datefield-error" id={errorId}>{error}</small>}
      {open && enabled && (
        <div className="datefield-pop" ref={pop} id={calendarId} role="group" aria-label="Календар вибору дати">
          <Suspense fallback={<span role="status">Завантаження календаря…</span>}>
            <Calendar value={iso} min={min} max={max} todayIso={today} initialDate={initialDate} onSelect={choose} />
          </Suspense>
          <div className="dfp-foot">
            <button type="button" className="text-btn" disabled={!!dateError(today, today, min, max)}
              onClick={() => choose(today)}>Сьогодні</button>
            <button type="button" className="text-btn" onClick={() => choose("")}>Очистити</button>
          </div>
        </div>
      )}
    </div>
  );
}
