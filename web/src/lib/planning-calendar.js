export const EVENT_STATUSES = [
  { value: "draft", label: "Чернетка", color: "#77796d" },
  { value: "planned", label: "Заплановано", color: "#70794e" },
  { value: "completed", label: "Виконано", color: "#28784d" },
  { value: "overdue", label: "Прострочено", color: "#a63d35" },
  { value: "postponed", label: "Перенесено", color: "#89652b" },
  { value: "cancelled", label: "Скасовано", color: "#656976" },
];
export async function loadCalendarEvents(list, params) {
  const first = await list({ ...params, page: 1, page_size: 100 });
  const items = first.items || first;
  if (!Array.isArray(items)) throw new Error("Не вдалося прочитати перелік заходів");
  if (!Number.isFinite(first.total)) return items;
  if (first.total > 10000) throw new Error("У періоді понад 10 000 заходів. Оберіть тиждень або уточніть вид заходу чи психолога.");
  const pages = Math.ceil(first.total / 100);
  const result = [...items];
  for (let page = 2; page <= pages; page += 4) {
    const batch = await Promise.all(Array.from({ length: Math.min(4, pages - page + 1) }, (_, i) => list({ ...params, page: page + i, page_size: 100 })));
    batch.forEach((response) => result.push(...response.items));
  }
  return [...new Map(result.map((event) => [event.id, event])).values()];
}
export function calendarEvent(event, activityLabel) {
  const status = EVENT_STATUSES.find((s) => s.value === event.status);
  const timed = Boolean(event.start_time);
  return {
    id: event.id,
    title: [
      event.activity_type === "aid" ? event.respondent_name : null,
      activityLabel,
      event.content || "Без опису",
      event.target_unit,
    ].filter(Boolean).join(" · "),
    start: timed ? `${event.date}T${event.start_time}` : event.date,
    ...(timed && event.end_time && event.end_time > event.start_time ? { end: `${event.date}T${event.end_time}` } : {}),
    allDay: !timed,
    color: status?.color || "#70794e",
    contrastColor: "#fff",
    extendedProps: { status: status?.label || event.status, source: event },
  };
}
export function inclusiveRangeEnd(endStr) {
  const date = new Date(`${endStr.slice(0, 10)}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}
