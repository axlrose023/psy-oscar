export default function PlanningFilters({ activeCount, children }) {
  return (
    <details className="planning-extra-filters">
      <summary>Додаткові фільтри{activeCount > 0 && ` · ${activeCount}`}</summary>
      <div className="planning-extra-fields">{children}</div>
    </details>
  );
}
