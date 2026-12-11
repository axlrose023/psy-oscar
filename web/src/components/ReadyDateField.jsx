import { useState } from "react";
import { DateInput } from "@mantine/dates";
import { ActionIcon } from "@mantine/core";
import Icon from "./Icon.jsx";
import { parseDateInput } from "../lib/date-input.js";

export default function ReadyDateField({
  id,
  value,
  onChange,
  disabled,
  min,
  max,
  placeholder = "дд.мм.рррр",
}) {
  const [opened, setOpened] = useState(false);
  const today = new Date();
  const todayValue = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  return (
    <div
      className="ready-date-field"
      data-calendar-open={opened}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          setOpened(false);
      }}
      onKeyDownCapture={(event) => {
        if (event.key === "Escape" && opened) {
          event.stopPropagation();
          event.preventDefault();
          setOpened(false);
        }
        if (
          event.key === "Enter" &&
          event.target.matches("input[data-dates-input]")
        )
          event.preventDefault();
      }}
    >
      <DateInput
        id={id}
        value={value || null}
        onChange={(next) => {
          onChange(next || "");
          setOpened(false);
        }}
        onFocus={() => setOpened(true)}
        onClick={() => setOpened(true)}
        disabled={disabled}
        minDate={min || undefined}
        maxDate={max || undefined}
        valueFormat="DD.MM.YYYY"
        dateParser={parseDateInput}
        placeholder={placeholder}
        clearable
        clearButtonProps={{ "aria-label": "Очистити дату" }}
        rightSection={
          <ActionIcon
            variant="subtle"
            disabled={disabled}
            aria-label="Відкрити календар"
            onClick={() => setOpened(true)}
          >
            <Icon name="calendar" size={17} />
          </ActionIcon>
        }
        clearSectionMode="both"
        popoverProps={{
          opened,
          onChange: setOpened,
          withinPortal: false,
          zIndex: 700,
        }}
        presets={[{ value: todayValue, label: "Сьогодні" }]}
        inputMode="numeric"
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
    </div>
  );
}
