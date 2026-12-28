import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { recovery } from "../src/api/index.js";
import { RecoveryHistory, RecoveryFields } from "../src/components/Recovery.jsx";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("retries the same dossier and opens a planned meeting from its own section", async () => {
  const onOpen = vi.fn();
  const onNew = vi.fn();
  vi.spyOn(recovery, "history").mockRejectedValueOnce(new Error("Втрачено з’єднання")).mockResolvedValue({
    can_create: true,
    upcoming: [{ id: "open", date: "2026-09-10", label: "Групова зустріч" }],
    items: [{ id: "closed", date: "2026-09-01", label: "Особиста зустріч" }],
  });
  const person = { first_name: "Приклад", username: "demo", department: "Група", personnel_category: "contract" };
  render(<RecoveryHistory id="person" person={person} onOpen={onOpen} onNew={onNew} />);
  fireEvent.click(await screen.findByRole("button", { name: "Повторити" }));
  const planned = await screen.findByRole("button", { name: /Групова зустріч/ });
  expect(planned.parentElement.querySelector("h4").textContent).toBe("Заплановані та відкриті");
  fireEvent.click(planned);
  expect(onOpen).toHaveBeenCalledWith("open");
  expect(screen.getByRole("button", { name: /Особиста зустріч/ }).parentElement.querySelector("h4").textContent).toBe("Підтверджена участь");
  fireEvent.click(screen.getByRole("button", { name: "Запланувати відновлення" }));
  expect(onNew).toHaveBeenCalledWith(expect.objectContaining({ id: "person", unit: "Група", personnel_category: "contract" }));
});

it("retains the recovery heading during pagination and removes rows from the earlier page", async () => {
  let finish;
  vi.spyOn(recovery, "history").mockResolvedValueOnce({ can_create: true, more_upcoming: true, upcoming: [{ id: "first", date: "2026-09-10", label: "Перша зустріч" }], items: [] })
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(<RecoveryHistory id="person" onOpen={vi.fn()} onNew={vi.fn()} />);
  await screen.findByRole("button", { name: /Перша зустріч/ });
  const heading = screen.getByRole("heading", { name: "Відновлення" });
  fireEvent.click(screen.getByRole("button", { name: "Далі" }));
  expect(screen.getByRole("heading", { name: "Відновлення" })).toBe(heading);
  expect(screen.queryByRole("button", { name: /Перша зустріч/ })).toBeNull();
  expect(screen.getByText("Перша зустріч").closest("[inert][aria-hidden=true]")).toBeTruthy();
  expect(screen.getByText(/показано попередні дані/).closest("[aria-busy=true]")).toBeTruthy();
  await act(async () => finish({ can_create: true, upcoming: [{ id: "second", date: "2026-09-20", label: "Наступна зустріч" }], items: [] }));
  await screen.findByRole("button", { name: /Наступна зустріч/ });
  expect(screen.getByText("Сторінка 2")).toBeTruthy();
  expect(screen.queryByText("Перша зустріч")).toBeNull();
  expect(document.activeElement.id).toBe("recovery-upcoming");
});

it("allows a correction only with a reason and a count covering the confirmed group", () => {
  const props = { editing: true, completed: true, changed: true, people: [{ id: "one", label: "Учасник" }] };
  const data = { actual_count: 0, confirmed: ["one"], reason: "Звірено список" };
  const { rerender } = render(<RecoveryFields {...props} data={data} />);
  const save = screen.getByRole("button", { name: "Зберегти уточнення" });
  expect(save.disabled).toBe(true);
  rerender(<RecoveryFields {...props} data={{ ...data, actual_count: 1, reason: " " }} />);
  expect(save.disabled).toBe(true);
  rerender(<RecoveryFields {...props} data={{ ...data, actual_count: 1 }} />);
  expect(save.disabled).toBe(false);
});
