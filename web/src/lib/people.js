// Єдине місце, де вирішується як показувати людину.
// Інструкція оперує ПІБ та військовим званням — логін показуємо лише коли ПІБ немає.

export function fullName(u) {
  if (!u) return "";
  return [u.last_name, u.first_name, u.patronymic].filter(Boolean).join(" ");
}

export function shortName(u) {
  if (!u) return "";
  const initials = [
    u.first_name ? u.first_name[0] + "." : null,
    u.patronymic ? u.patronymic[0] + "." : null,
  ].filter(Boolean).join(" ");
  const short = [u.last_name, initials].filter(Boolean).join(" ");
  return short || u.username || "";
}

/** ПІБ (+ звання, якщо є) — для таблиць і заголовків. */
export function personLabel(u) {
  if (!u) return "—";
  const name = fullName(u) || u.username;
  return u.military_rank ? `${name}, ${u.military_rank}` : name;
}

/** ПІБ + логін — для пікерів, де важливо не переплутати однофамільців. */
export function pickerLabel(u) {
  if (!u) return "";
  const name = fullName(u);
  return name ? `${name} (${u.username})` : u.username || "";
}

export function initials(u) {
  if (!u) return "??";
  const l = (u.last_name || "")[0] || "";
  const f = (u.first_name || "")[0] || "";
  return (l + f).toUpperCase() || (u.username || "??").slice(0, 2).toUpperCase();
}

export function fmtDate(iso) {
  if (!iso) return "—";
  if (typeof iso === "string" && /^\d{4}-\d{2}-\d{2}$/.test(iso))
    return iso.split("-").reverse().join(".");
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}`;
}

export function fmtDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return `${fmtDate(iso)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function fmtKyivDateTime(value) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("uk-UA", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "Europe/Kyiv",
  }).format(new Date(value));
}

/** День тижня для дати — колонка 2 реєстраційного журналу заповнюється автоматично. */
export function weekday(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return ["Неділя", "Понеділок", "Вівторок", "Середа", "Четвер", "П'ятниця", "Субота"][d.getDay()];
}

export function todayLocal() {
  const d = new Date();
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}


export const visitBasisLabels = {
  "": "Не вказано",
  self: "Самозвернення",
  referral: "Направлення керівника",
  psychologist: "Ініціатива психолога",
};

export function certificateTime(row, showId = false) {
  const interval = row.start_time && row.end_time
    ? `${row.start_time.slice(0, 5)}–${row.end_time.slice(0, 5)}`
    : row.start_time?.slice(0, 5);
  // UUIDv7 begins with a timestamp. Its tail distinguishes same-time visits.
  const id = row.event_id.slice(-8);
  return [interval, (!row.start_time || !row.end_time || showId) && id]
    .filter(Boolean).join(" · ");
}
