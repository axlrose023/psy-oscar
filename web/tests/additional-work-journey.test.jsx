import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { events } from "../src/api/index.js";
import AdditionalWorkFields from "../src/components/AdditionalWorkFields.jsx";
import { additionalDetails, additionalError } from "../src/lib/additional-work.js";
import { calendarEvent } from "../src/lib/planning-calendar.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("retains a saved specialist when the directory is temporarily unavailable", async () => {
  const prop = {
    extra: { kind: "supervision", source: "Журнал", minutes: null },
    recipient: "saved", onRecipient: vi.fn(), onExtra: vi.fn(), reason: null,
    event: { specialist_recipient_id: "saved", specialist_recipient_name: "Фахівець" },
  };
  vi.spyOn(events, "schedulingStaff").mockRejectedValueOnce(new Error("Втрачено з’єднання")).mockResolvedValue([{ id: "another", username: "staff" }]);
  render(<AdditionalWorkFields {...prop} />);
  const list = screen.getByLabelText("Отримувач-фахівець");
  fireEvent.click(await screen.findByRole("button", { name: "Повторити" }));
  await screen.findByRole("option", { name: "staff" });
  expect(list.value).toBe("saved");
  fireEvent.change(screen.getByLabelText("Вид додаткової роботи"), { target: { value: "psychologist_training" } });
  expect(prop.onRecipient).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Вид додаткової роботи"), { target: { value: "children" } });
  expect(prop.onRecipient).toHaveBeenCalledWith("");
});

it("shows a completed result with a recorded zero and reserves changes for the correction action", () => {
  const edit = vi.fn();
  const data = { status: "completed", result: "Проведено", actual_count: 0 };
  render(<AdditionalWorkFields event={data} extra={{ kind: "children", minutes: 45, source: "Журнал" }}
    reason={null} onEdit={edit} readOnly />);
  expect(screen.getByText("45 хв")).toBeTruthy();
  expect(screen.getByText("Фактично присутні · 0")).toBeTruthy();
  expect(screen.getByText("Проведено")).toBeTruthy();
  expect(screen.queryByRole("textbox")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Уточнити облік" }));
  expect(edit).toHaveBeenCalledTimes(1);
});

it("retains an unknown duration, validates the completed measures and labels a recipient’s calendar", () => {
  const work = additionalDetails({ kind: "other", source: " Журнал ", minutes: "" });
  expect(work).toEqual({ kind: "other", source: "Журнал", minutes: null });
  expect(additionalError(work, "")).toBe("");
  expect(additionalError(work, 0)).toBe("");
  expect(additionalError(work, 1.5)).toContain("цілим");
  expect(additionalError({ ...work, minutes: 1441 })).toContain("1440");
  expect(calendarEvent({ date: "2036-01-01", activity_type: "other", received_subtype: "supervision" }, "Додаткові").title).toBe("Супервізія / інтервізія");
});
