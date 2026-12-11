import { EVENT_STATUSES } from "../lib/planning-calendar.js";

export default function PlanningFilters({ mobile, statuses, children }) {
  return (
    <details className="calendar-filter-group" open={!mobile}>
      <summary>
        Фільтри ·{" "}
        {statuses.length
          ? statuses
              .map((id) => EVENT_STATUSES.find((s) => s.value === id)?.label)
              .join(", ")
          : "Усі статуси"}
      </summary>
      {children}
    </details>
  );
}
