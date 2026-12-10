import { useState, useEffect } from "react";
import { fmtDateTime, shortName } from "../lib/people.js";
import Icon from "./Icon.jsx";

const EVENT_LABELS = {
  created: "Створено",
  updated: "Змінено",
};

/**
 * Журнал змін запису — вимога Інструкції «фіксується дані психолога і дата внесення змін».
 * `load` — функція, що повертає масив записів історії.
 */
export default function HistoryLog({ load, deps = [] }) {
  const [items, setItems] = useState(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open || items !== null) return;
    load()
      .then((res) => setItems(res || []))
      .catch(() => setItems([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ...deps]);

  return (
    <div className="ef-block">
      <button
        type="button"
        className="text-btn history-toggle"
        aria-expanded={open}
        style={{ padding: 0 }}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="chevron" size={16} className="disclosure-chevron" />
        <span>Історія змін</span>
      </button>

      {open && items === null && (
        <div style={{ fontSize: 12, color: "var(--text-faint)", marginTop: 8 }}>
          Завантаження…
        </div>
      )}

      {open && items !== null && items.length === 0 && (
        <div style={{ fontSize: 12, color: "var(--text-faint)", marginTop: 8 }}>
          — записів немає —
        </div>
      )}

      {open && items !== null && items.length > 0 && (
        <ul
          style={{
            listStyle: "none",
            margin: "8px 0 0",
            padding: 0,
            display: "flex",
            flexDirection: "column",
            gap: 6,
          }}
        >
          {items.map((h) => (
            <li
              key={h.id}
              style={{
                fontSize: 12,
                lineHeight: 1.5,
                borderLeft: "2px solid var(--line, #E8E4DC)",
                paddingLeft: 10,
              }}
            >
              <span style={{ fontWeight: 600 }}>
                {EVENT_LABELS[h.event_type] || h.event_type}
              </span>
              {" · "}
              <span style={{ color: "var(--text-faint)" }}>
                {fmtDateTime(h.created_at)}
              </span>
              {h.changed_by && <> · {shortName(h.changed_by)}</>}
              {h.description && (
                <div style={{ color: "var(--text-faint)" }}>
                  {h.description}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
