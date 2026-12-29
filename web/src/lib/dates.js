import { Temporal } from "temporal-polyfill";
// Calendar dates must not be shifted to yesterday by UTC serialization.
export function calendarDate(value = new Date()) {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}

export function kyivDate(value = new Date()) {
  return kyivDateTime(value.toISOString()).slice(0, 10);
}

export function kyivDateTime(instant) {
  if(!instant)return "";
  const utc = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(instant) ? instant : instant+"Z";
  return Temporal.Instant.from(utc).toZonedDateTimeISO("Europe/Kyiv").toPlainDateTime().toString({smallestUnit:"minute"});
}

export function kyivDeadline(local) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(local))
    throw new Error("Вкажіть дату й час виконання за Києвом.");
  try {
    return Temporal.PlainDateTime.from(local).toZonedDateTime("Europe/Kyiv",{disambiguation:"reject"}).toInstant().toString();
  } catch {
    throw new Error("Оберіть однозначний час за Києвом. Перевірте годину переходу на літній або зимовий час.");
  }
}
