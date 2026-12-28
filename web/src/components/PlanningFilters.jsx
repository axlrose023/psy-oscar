import { GuideSlot } from "../help/Guidance.jsx";
import { useId, useState } from "react";
import Icon from "./Icon.jsx";
import { EVENT_STATUSES } from "../lib/planning-calendar.js";

export function PlanningStatuses({ statuses, setStatuses, counts, updating }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const selected = EVENT_STATUSES.filter((status) => statuses.includes(status.value));
  const all = !selected.length || selected.length === EVENT_STATUSES.length;
  const multiple = !all && selected.length > 1;
  const label = all ? "Усі" : multiple ? `вибрано ${selected.length} з ${EVENT_STATUSES.length}` : selected[0].label;
  return (
    <div className="planning-statuses">
      <button type="button" className="planning-filter-tool planning-status-trigger"
        aria-controls={id} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        Статус · {label}
        {multiple && <span className="sr-only"> · {selected.map((status) => status.label).join(", ")}</span>}
        <Icon name="chevron" size={14} />
      </button>
      <div id={id} className="statusbar-pills">
        <span className="lbl">Статус</span>
        {EVENT_STATUSES.map(({ value, color, label }) => (
          <button type="button" key={value} className={statuses.includes(value) ? "pill on" : "pill"}
            aria-pressed={statuses.includes(value)}
            onClick={() => setStatuses((old) => old.includes(value) ? old.filter((item) => item !== value) : [...old, value])}>
            <span className="dot" style={{ background: color }} />
            {label}<span className="cnt" aria-hidden={updating || undefined}>{counts ? counts[value] ?? 0 : "—"}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function PlanningEmpty({ statuses, onShowAll }) {
  return (
    <div className="planning-empty">
      <span role="status">За вибраними умовами заходів немає.</span>
      {statuses.length > 0 && statuses.length < EVENT_STATUSES.length && (
        onShowAll
          ? <button type="button" className="text-btn" onClick={onShowAll}>Показати всі статуси</button>
          : <span className="text-btn">Показати всі статуси</span>
      )}
    </div>
  );
}

export default function PlanningFilters({ activeCount, groupStudy, onToggleGroupStudy, children }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  return (
    <div className="planning-extra-filters">
      <div className="planning-filter-tools">
        <GuideSlot goals="group" target="planning.group"
          action={groupStudy ? "Виберіть захід СПД або груповий скринінг за потрібну дату."
            : "Натисніть «Дослідження підрозділів» і знайдіть потрібний захід."} />
        <button type="button" className="planning-filter-tool" data-guide="planning.group" aria-pressed={groupStudy} onClick={onToggleGroupStudy}>
          <Icon name={groupStudy ? "check" : "people"} size={16} /> Дослідження підрозділів
        </button>
        <button type="button" className="planning-filter-tool" aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(!expanded)}>
          Додаткові фільтри{activeCount > 0 && ` · ${activeCount}`}
          <Icon name="chevron" size={14} />
        </button>
      </div>
      <div id={id} hidden={!expanded}>
        <div className="planning-extra-fields">{children}</div>
      </div>
    </div>
  );
}
