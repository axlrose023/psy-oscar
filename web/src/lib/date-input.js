export function formatDate(iso) {
  return iso ? iso.split("-").reverse().join(".") : "";
}

export function parseDateInput(text) {
  const raw = text.trim();
  let day, month, year;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    [year, month, day] = raw.split("-");
  } else {
    const match = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})$/.exec(raw)
      || /^(\d{2})(\d{2})(\d{4}|\d{2})$/.exec(raw);
    if (!match) return null;
    [, day, month, year] = match;
  }
  if (year.length === 2) year = "20" + year;
  if (Number(year) === 0) return null;
  const iso = [year, month.padStart(2, "0"), day.padStart(2, "0")].join("-");
  const date = new Date(iso + "T12:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
}

export function dateError(text, iso, min, max, required) {
  if (!text) return required ? "Введіть дату." : "";
  if (!iso) return "Введіть дійсну дату у форматі дд.мм.рррр.";
  if (min && iso < min) return "Найраніша дата — " + formatDate(min) + ".";
  if (max && iso > max) return "Найпізніша дата — " + formatDate(max) + ".";
  return "";
}
