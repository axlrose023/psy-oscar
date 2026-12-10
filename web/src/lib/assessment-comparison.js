export function compareAttempts(first, second, unit = "raw") {
  if (
    first.version_id !== second.version_id ||
    (first.norm_group || "") !== (second.norm_group || "")
  )
    throw new Error("Порівняння потребує однакової редакції та таблиці норм");
  const ids = [
    ...new Set([...first.scales, ...second.scales].map((s) => s.id)),
  ];
  return ids.map((id) => {
    const a = first.scales.find((s) => s.id === id),
      b = second.scales.find((s) => s.id === id);
    const before = Number.isFinite(a?.[unit]) ? a[unit] : null,
      after = Number.isFinite(b?.[unit]) ? b[unit] : null;
    return {
      id,
      label: b?.label || a?.label || id,
      before,
      after,
      delta:
        before === null || after === null
          ? null
          : Number((after - before).toPrecision(12)),
      beforeIssue: a?.issue,
      afterIssue: b?.issue,
    };
  });
}
export const comparisonNumber = (value) =>
  value === null
    ? "Недоступний"
    : new Intl.NumberFormat("uk-UA", { maximumSignificantDigits: 10 }).format(
        value,
      );
