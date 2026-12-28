import { useState, useEffect, useRef, useId, useMemo } from "react";
import { useReadKey } from "../hooks/useListView.js";
import { users } from "../api/index.js";
import { pickerLabel as respondentLabel } from "../lib/people.js";
import { PERSONNEL_CATEGORIES } from "../data.js";

const EMPTY_RESULTS = [];

export default function RespondentPicker({
  value,
  onChange,
  onSelectPerson,
  onClear,
  focusOnMount = false,
  excludeIds = EMPTY_RESULTS,
  pageSize = 20,
  disabled,
  activeOnly = false,
  required = true,
  personRole = "respondent",
  label = "Респондент",
  placeholder = "Знайти людину за прізвищем…",
  hint = "Шукайте за прізвищем, логіном або ІПН — далі оберіть зі списку",
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [response, setResponse] = useState(null);
  const [selection, setSelection] = useState(null);
  const [retry, setRetry] = useState(0);
  const [selectionRetry, setSelectionRetry] = useState(0);
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const wrapRef = useRef(null);
  const inputRef = useRef(null);
  const normalized = query.trim();
  const selected =
    selection && selection.value === value ? selection.person : null;
  const selectionError =
    selection && selection.value === value ? selection.error : "";
  const expanded = open && (!!normalized || personRole === "psychologist") && !disabled && !value;
  const requestKey = useReadKey(JSON.stringify([expanded, normalized, page, personRole, activeOnly, pageSize]), retry);
  const current = response?.key === requestKey ? response : null;
  const loading = !current;
  const results = useMemo(
    () => current?.items.filter((person) => !excludeIds.includes(person.id)) || EMPTY_RESULTS,
    [current, excludeIds],
  );

  useEffect(() => {
    if (!value || selected) return;
    let active = true;
    users
      .get(value)
      .then((person) => {
        if (active) setSelection({ value, person, error: "" });
      })
      .catch((e) => {
        if (active) setSelection({ value, person: null, error: e.message });
      });
    return () => {
      active = false;
    };
  }, [value, selected, selectionRetry]);

  useEffect(() => {
    if (!expanded) return;
    let active = true;
    const timer = setTimeout(() => {
      users
        .list({
          role: personRole,
          search: normalized || undefined,
          page,
          page_size: pageSize,
          is_active: activeOnly ? true : undefined,
          is_archived: activeOnly ? false : undefined,
        })
        .then((result) => {
          if (active) {
            setResponse({
              key: requestKey,
              items: result.items || [],
              total: result.total,
              error: "",
            });
            setCursor(0);
          }
        })
        .catch((e) => {
          if (active)
            setResponse({ key: requestKey, items: [], error: e.message });
        });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [expanded, normalized, retry, activeOnly, pageSize, page, personRole, requestKey]);

  useEffect(() => {
    const close = (e) => {
      if (!wrapRef.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);

  useEffect(() => {
    if (expanded && results[cursor]) {
      document
        .getElementById(`${id}-option-${cursor}`)
        ?.scrollIntoView?.({ block: "nearest" });
    }
  }, [expanded, cursor, results, id]);

  function pick(person) {
    setSelection({ value: person.id, person, error: "" });
    setQuery("");
    setPage(1);
    setResponse(null);
    setOpen(false);
    if (onSelectPerson) onSelectPerson(person);
    else onChange(person.id);
  }

  function clear() {
    setSelection(null);
    setQuery("");
    setPage(1);
    setResponse(null);
    setOpen(false);
    onChange("");
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  function keydown(e) {
    if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (expanded && ["PageDown", "PageUp"].includes(e.key)) {
      e.preventDefault();
      if (e.key === "PageDown" && page * pageSize < current?.total) setPage(page + 1);
      if (e.key === "PageUp" && page > 1) setPage(page - 1);
    } else if (e.key === "Enter" && expanded) {
      e.preventDefault();
      if (results[cursor]) pick(results[cursor]);
    } else if (["ArrowDown", "ArrowUp"].includes(e.key)) {
      e.preventDefault();
      setOpen(true);
      if (results.length)
        setCursor((n) =>
          Math.max(
            0,
            Math.min(results.length - 1, n + (e.key === "ArrowDown" ? 1 : -1)),
          ),
        );
    }
  }

  function meta(person) {
    return [
      person.military_rank,
      PERSONNEL_CATEGORIES.find((c) => c.value === person.personnel_category)
        ?.label,
    ]
      .filter(Boolean)
      .join(" · ");
  }

  if (value) {
    return (
      <div className="field picker" ref={wrapRef}>
        <span className="field-label">{label}</span>
        {selected ? (
          <div className="picker-chosen">
            <span className="picker-avatar" aria-hidden="true">
              {(
                (selected.last_name?.[0] || "") +
                (selected.first_name?.[0] || "")
              ).toUpperCase() || "??"}
            </span>
            <span className="picker-chosen-text">
              <span className="picker-chosen-name">
                {respondentLabel(selected)}
              </span>
              {meta(selected) && (
                <span className="picker-chosen-meta">{meta(selected)}</span>
              )}
            </span>
            {!disabled && (
              <button type="button" className="btn ghost small" onClick={onClear || clear}>
                Змінити
              </button>
            )}
          </div>
        ) : (
          <div className="picker-chosen">
            <span role={selectionError ? "alert" : "status"}>
              {selectionError
                ? `Не вдалося завантажити обрану людину. ${selectionError}`
                : "Завантаження обраної людини…"}
            </span>
            {selectionError && (
              <button
                type="button"
                className="btn ghost small"
                onClick={() => {
                  setSelection(null);
                  setSelectionRetry((n) => n + 1);
                }}
              >
                Повторити
              </button>
            )}
            {!disabled && (
              <button type="button" className="btn ghost small" onClick={onClear || clear}>
                Змінити
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="field picker" ref={wrapRef} onBlur={(e) => {
      if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
    }}>
      <label className="field-label" htmlFor={`${id}-input`}>
        {label}{" "}
        {required && (
          <span className="req" aria-hidden="true">
            *
          </span>
        )}
      </label>
      <div className="picker-input-wrap">
        <span className="picker-icon" aria-hidden="true" />
        <input
          id={`${id}-input`}
          ref={inputRef}
          autoFocus={focusOnMount}
          data-autofocus={focusOnMount || undefined}
          className="input picker-input"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={expanded ? `${id}-list` : undefined}
          aria-activedescendant={
            expanded && results[cursor] ? `${id}-option-${cursor}` : undefined
          }
          aria-required={required}
          aria-describedby={hint ? `${id}-hint` : undefined}
          placeholder={placeholder}
          value={query}
          maxLength={200}
          onChange={(e) => {
            setPage(1);
            setQuery(e.target.value);
            setOpen(true);
            setCursor(0);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={keydown}
          disabled={disabled}
          autoComplete="off"
        />
      </div>
      {expanded && (
        <div className="picker-list">
          <ul
            id={`${id}-list`}
            role="listbox"
            aria-label={`Результати пошуку: ${label}`}
            aria-busy={loading}
            className="picker-options"
          >
            {results.map((person, i) => (
              <li
                key={person.id}
                id={`${id}-option-${i}`}
                role="option"
                aria-selected={i === cursor}
                className={`picker-item${i === cursor ? " on" : ""}`}
                onMouseEnter={() => setCursor(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(person)}
              >
                <span className="picker-item-name">
                  {respondentLabel(person)}
                </span>
                {meta(person) && (
                  <span className="picker-item-meta">{meta(person)}</span>
                )}
              </li>
            ))}
          </ul>
          {loading && (
            <div className="picker-empty" role="status">
              Шукаємо…
            </div>
          )}
          {current?.error && (
            <div className="picker-empty" role="alert">
              Не вдалося виконати пошук. {current.error}{" "}
              <button
                type="button"
                className="text-btn"
                onClick={() => {
                  setResponse(null);
                  setRetry((n) => n + 1);
                }}
              >
                Повторити
              </button>
            </div>
          )}
          {!loading && !current?.error && !results.length && (
            <div className="picker-empty" role="status">
              {current?.items.length
                ? "На цій сторінці всіх людей уже додано."
                : personRole === "psychologist" ? "Психологів не знайдено."
                : "Нікого не знайдено. Уточніть пошук або додайте людину в розділі «Особовий склад»."}
            </div>
          )}
          {(page > 1 || current?.total > pageSize) && (
            <div className="picker-count picker-pagination">
              {current && !current.error && <span role="status">
                {page === 1 && !excludeIds.length ? `Показано ${results.length} із ${current.total}` : `Сторінка ${page} · Знайдено ${current.total}`}
              </span>}
              <button type="button" className="text-btn" disabled={page === 1}
                onClick={() => { inputRef.current?.focus(); setPage(page - 1); }}>Назад</button>
              <button type="button" className="text-btn" disabled={!current || page * pageSize >= current.total || !!current.error}
                onClick={() => { inputRef.current?.focus(); setPage(page + 1); }}>Далі</button>
            </div>
          )}
        </div>
      )}
      {hint && (
        <div className="hint" id={`${id}-hint`}>
          {hint}
        </div>
      )}
    </div>
  );
}
