import { useState, useEffect, useRef } from "react";
import { lazy, Suspense } from "react";
import { useUiFeatures } from "../lib/ui-features.js";
const ReadyDateField = lazy(() => import("./ReadyDateField.jsx"));

export default function DateField(props) {
  const { features } = useUiFeatures();
  return features.components ? (
    <Suspense
      fallback={
        <div className="ready-date-loading" role="status">
          Завантаження календаря…
        </div>
      }
    >
      <ReadyDateField {...props} />
    </Suspense>
  ) : (
    <LegacyDateField {...props} />
  );
}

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

function toIso(d) {
  const copy = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return copy.toISOString().slice(0, 10);
}
function fromIso(iso) {
  if (!iso) return null;
  const d = new Date(iso + "T00:00:00");
  return Number.isNaN(d.getTime()) ? null : d;
}
/** 05.07.2026 — формат, у якому дати пишуть в Інструкції */
function display(iso) {
  const d = fromIso(iso);
  return d
    ? `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}`
    : "";
}
/** приймає 5.7.2026, 05072026, 05.07.26 — психолог набирає як звик */
function parseTyped(text) {
  const digits = text.replace(/\D/g, "");
  if (digits.length !== 6 && digits.length !== 8) return null;
  const day = +digits.slice(0, 2);
  const month = +digits.slice(2, 4);
  let year = +digits.slice(4);
  if (digits.length === 6) year += 2000;
  const d = new Date(year, month - 1, day);
  if (d.getDate() !== day || d.getMonth() !== month - 1) return null;
  return toIso(d);
}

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

/**
 * Поле дати з власним календарем.
 *
 * Нативний <input type="date"> у кожному браузері свій: різна іконка, різний
 * порядок частин, у Safari взагалі інша поведінка. Тут — однаковий вигляд,
 * український календар з понеділка, кнопки «Сьогодні» і «Очистити»,
 * і ввід із клавіатури у звичному форматі 05.07.2026.
 */
function LegacyDateField({
  id,
  value,
  onChange,
  disabled,
  min,
  max,
  placeholder = "дд.мм.рррр",
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(null); // null → показуємо значення, рядок → користувач набирає
  const [view, setView] = useState(fromIso(value) || new Date());
  const wrapRef = useRef(null);

  const text = typed ?? display(value);

  useEffect(() => {
    function onClickOutside(e) {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
        setTyped(null);
      }
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [value]);

  function commitTyped() {
    if (typed === null) return;
    if (!typed.trim()) {
      onChange("");
      setTyped(null);
      return;
    }
    const iso = parseTyped(typed);
    if (iso) {
      onChange(iso);
      setView(fromIso(iso));
    }
    setTyped(null); // не розібрали — показуємо збережене значення
  }

  function choose(d) {
    onChange(toIso(d));
    setTyped(null);
    setOpen(false);
  }

  const todayIso = toIso(new Date());
  const days = monthGrid(view);

  return (
    <div
      className="datefield"
      ref={wrapRef}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.preventDefault();
          e.stopPropagation();
          setTyped(null);
          setOpen(false);
          wrapRef.current?.querySelector("input")?.focus();
        }
      }}
    >
      <input
        id={id}
        className="input datefield-input"
        value={text}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => setTyped(e.target.value)}
        onClick={() => !disabled && setOpen(true)}
        onBlur={commitTyped}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commitTyped();
            setOpen(false);
          }
          if (e.key === "Escape") {
            setTyped(null);
            setOpen(false);
          }
        }}
        autoComplete="off"
        inputMode="numeric"
      />
      <button
        type="button"
        className="datefield-btn"
        onClick={() => !disabled && setOpen((v) => !v)}
        disabled={disabled}
        aria-label="Відкрити календар"
      />

      {open && !disabled && (
        <div className="datefield-pop">
          <div className="dfp-head">
            <button
              type="button"
              className="dfp-nav"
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
              const iso = toIso(d);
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
                  onClick={() => choose(d)}
                >
                  {d.getDate()}
                </button>
              );
            })}
          </div>

          <div className="dfp-foot">
            <button
              type="button"
              className="text-btn"
              onClick={() => choose(new Date())}
            >
              Сьогодні
            </button>
            <button
              type="button"
              className="text-btn"
              onClick={() => {
                onChange("");
                setOpen(false);
              }}
            >
              Очистити
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
