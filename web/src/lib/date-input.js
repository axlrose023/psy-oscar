// Keep accepted legacy keyboard formats and date-only strings when using a library field.
export function parseDateInput(text) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) text = `${text.slice(8, 10)}${text.slice(5, 7)}${text.slice(0, 4)}`;
  const digits = text.replace(/\D/g, "");
  if (digits.length !== 6 && digits.length !== 8) return null;
  const day = +digits.slice(0, 2), month = +digits.slice(2, 4);
  let year = +digits.slice(4);
  if (digits.length === 6) year += 2000;
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
