import { additionalLabel } from "./additional-work.js";

export const EVENT_STATUSES = [
  { value: "draft", label: "Чернетка", color: "#77796d" },
  { value: "planned", label: "Заплановано", color: "#70794e" },
  { value: "completed", label: "Виконано", color: "#afd7a4", contrast: "#233b24" },
  { value: "overdue", label: "Прострочено", color: "#a63d35" },
  { value: "postponed", label: "Перенесено", color: "#e7bc42", contrast: "#392e0b" },
  { value: "cancelled", label: "Скасовано", color: "#656976" },
];
export function formatPlanningDate(iso) {
  return iso?.split("-").reverse().join(".") || "—";
}

export function screeningReturn(source, returnState, focusResults, focusAttempt) {
  const remembered = returnState?.reopenEvent;
  if (!source && !remembered?.testPerson) return returnState;
  if (!source || (remembered && (
    source.event_id !== remembered.id || source.respondent_id !== remembered.testPerson
  ))) {
    const state = { ...returnState };
    delete state.reopenEvent;
    return state;
  }
  return {
    ...returnState,
    planningView: returnState?.planningView || {
      cursor: source.date,
      period: { from: source.date, to: source.date },
    },
    reopenEvent: {
      id: source.event_id,
      testPerson: source.respondent_id,
      focusResults,
      focusAttempt,
    },
  };
}

export function eventTimeRange(start, end) {
  if (!start) return "Час не вказано";
  return [start.slice(0, 5), end?.slice(0, 5)].filter(Boolean).join("–");
}

const kyivDateFormatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Kyiv",
});

export function kyivCalendarDay(offset = 0, now = new Date()) {
  const local = kyivDateFormatter.format(now);
  if (!offset) return local;
  const shifted = new Date(local + "T12:00:00Z");
  shifted.setUTCDate(shifted.getUTCDate() + offset);
  return shifted.toISOString().slice(0, 10);
}
export async function loadCalendarEvents(list, params) {
  const first = await list({ ...params, page: 1, page_size: 100 });
  const items = first.items || first;
  if (!Array.isArray(items))
    throw new Error("Не вдалося прочитати перелік заходів");
  if (!Number.isFinite(first.total)) return items;
  if (first.total > 10000)
    throw new Error(
      "У періоді понад 10 000 заходів. Оберіть тиждень або уточніть вид заходу чи психолога.",
    );
  const pages = Math.ceil(first.total / 100);
  const result = [...items];
  for (let page = 2; page <= pages; page += 4) {
    const batch = await Promise.all(
      Array.from({ length: Math.min(4, pages - page + 1) }, (_, i) =>
        list({ ...params, page: page + i, page_size: 100 }),
      ),
    );
    for (const response of batch) {
      if (response.total !== first.total || !Array.isArray(response.items))
        throw new Error("Перелік заходів змінився. Оновіть календар.");
      result.push(...response.items);
    }
  }
  if (
    result.length !== first.total ||
    new Set(result.map((event) => event.id)).size !== first.total
  )
    throw new Error("Перелік заходів змінився. Оновіть календар.");
  return result;
}
export function calendarEvent(event, activityLabel) {
  const status = EVENT_STATUSES.find((s) => s.value === event.status);
  const timed = Boolean(event.start_time);
  return {
    id: event.id,
    title: [
      ["aid", "adaptation", "screening"].includes(event.activity_type)
        ? event.respondent_name
        : null,
      additionalLabel(event) || activityLabel,
      event.content || (additionalLabel(event) ? null : "Без опису"),
      event.target_unit,
    ]
      .filter(Boolean)
      .join(" · "),
    start: timed ? `${event.date}T${event.start_time}` : event.date,
    ...(timed && event.end_time && event.end_time > event.start_time
      ? { end: `${event.date}T${event.end_time}` }
      : {}),
    allDay: !timed,
    color: status?.color || "#70794e",
    contrastColor: status?.contrast || "#fff",
    extendedProps: { status: status?.label || event.status, source: event },
  };
}
export function inclusiveRangeEnd(endStr) {
  const date = new Date(`${endStr.slice(0, 10)}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}
