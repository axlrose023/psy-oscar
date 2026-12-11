import { DatePicker } from "@mantine/dates";

export default function ReadyCalendar({ value, onSelect, min, max, initialDate }) {
  return (
    <DatePicker
      value={value || null}
      defaultDate={initialDate}
      onChange={(iso) => onSelect(iso || "")}
      minDate={min || undefined}
      maxDate={max || undefined}
      ariaLabels={{
        previousMonth: "Попередній місяць",
        nextMonth: "Наступний місяць",
        previousYear: "Попередній рік",
        nextYear: "Наступний рік",
        previousDecade: "Попереднє десятиріччя",
        nextDecade: "Наступне десятиріччя",
        monthLevelControl: "Оберіть місяць",
        yearLevelControl: "Оберіть рік",
      }}
    />
  );
}
