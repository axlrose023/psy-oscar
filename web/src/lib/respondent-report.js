// Read existing result records; never derive an overall clinical score.
export async function loadRespondentResults(
  list,
  respondentId,
  isActive = () => true,
) {
  const params = { respondent_id: respondentId, page_size: 100 };
  const first = await list({ ...params, page: 1 });
  if (
    !Array.isArray(first.items) ||
    !Number.isInteger(first.total) ||
    first.total < 0
  )
    throw new Error("Не вдалося прочитати перелік результатів");
  const records = [...first.items];
  const pages = Math.ceil(first.total / 100);
  for (let page = 2; page <= pages; page += 4) {
    if (!isActive()) return [];
    const batch = await Promise.all(
      Array.from({ length: Math.min(4, pages - page + 1) }, (_, i) =>
        list({ ...params, page: page + i }),
      ),
    );
    for (const response of batch) {
      if (response.total !== first.total || !Array.isArray(response.items))
        throw new Error("Перелік результатів змінився. Оновіть звіт.");
      records.push(...response.items);
    }
  }
  const unique = [...new Map(records.map((r) => [r.id, r])).values()];
  if (
    unique.length !== first.total ||
    unique.some((r) => r.respondent?.id !== respondentId)
  )
    throw new Error(
      "Не вдалося завантажити повний перелік результатів. Оновіть звіт.",
    );
  return unique.sort(
    (a, b) =>
      b.test_date.localeCompare(a.test_date) ||
      (b.created_at || "").localeCompare(a.created_at || "") ||
      b.id.localeCompare(a.id),
  );
}
export function reportRecords(records, { from, to, activity }) {
  return records.filter(
    (r) =>
      (!from || r.test_date >= from) &&
      (!to || r.test_date <= to) &&
      (!activity || r.activity_type === activity),
  );
}
