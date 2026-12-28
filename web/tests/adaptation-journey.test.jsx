import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { adaptation } from "../src/api/index.js";
import { AdaptationQueue, AdaptationRegister } from "../src/components/Adaptation.jsx";
import AdaptationPeriodPage from "../src/pages/AdaptationPeriod.jsx";
import { calendarEvent } from "../src/lib/planning-calendar.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each([
  ["/", "До робочого столу"],
  ["/adaptation", "До адаптації"],
])("restores the filtered deadline queue opened from %s", async (path, backLabel) => {
  const item = { id: "s1", period_id: "p1", person: "Навчальний приклад", stage: 1, status: "due" };
  vi.spyOn(adaptation, "queue").mockResolvedValue({ items: [item] });
  vi.spyOn(adaptation, "getPeriod").mockResolvedValue({
    id: "p1", person: item.person, responsible: "Психолог", enrolled: "2025-01-31",
    closed: true, first_contract: true, can_write: true, registrars: [],
    stages: [{ id: "s1", ordinal: 1, completed: "2025-04-30", status: "completed",
      revision: 1, meetings: [], documents: [], pending_scans: [] }],
  });
  vi.spyOn(adaptation, "notes").mockResolvedValue({
    revision: 1,
    notes: { verdict: "добре", first_day: "2025-04-01", last_day: "2025-04-30", interview: "Погоджено наступну зустріч." },
  });
  const router = createMemoryRouter([
    { path, element: <AdaptationQueue /> },
    { path: "/adaptation/periods/:id", element: <AdaptationPeriodPage /> },
  ], { initialEntries: [{ pathname: path, state: { adaptationQueue: { view: "due", offset: 0 } } }] });
  render(<RouterProvider router={router} />);
  fireEvent.click(await screen.findByRole("button", { name: /Навчальний приклад/ }));
  expect(router.state.location.pathname + router.state.location.search).toBe("/adaptation/periods/p1?stage=s1");
  expect(await screen.findByText("Погоджено наступну зустріч.")).toBeTruthy();
  expect(screen.getByText("Навчальний приклад")).toBeTruthy();
  expect(screen.queryByRole("textbox")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: backLabel }));
  await screen.findByRole("button", { name: /Навчальний приклад/ });
  expect(screen.getByRole("combobox").value).toBe("due");
});

it("keeps the registered number visible after the clerk completes the final packet", async () => {
  vi.spyOn(adaptation, "pending").mockResolvedValue([{
    id: "packet", period_id: "p1", stage_id: "s1", last_name: "Приклад", recipient: "Отримувач", can_register: true, revision: 1,
  }]);
  const issue = vi.spyOn(adaptation, "issue").mockResolvedValue({ id: "doc" });
  render(<AdaptationRegister />);
  fireEvent.click(await screen.findByRole("button", { name: /Приклад/ }));
  const number = screen.getByLabelText("Номер у журналі ДСК");
  fireEvent.change(number, { target: { value: "А-12" } });
  fireEvent.click(within(number.closest("form")).getByRole("button", { name: "Підтвердити реєстрацію" }));
  expect((await screen.findByRole("status")).textContent).toContain("А-12");
  expect(screen.queryByRole("button", { name: /Приклад/ })).toBeNull();
  expect(issue).toHaveBeenCalledWith("p1", "s1", expect.objectContaining({ scan_id: "packet", number: "А-12" }));
});

it("keeps the adaptation filter mounted while replacing rows for the selected period", async () => {
  let finish;
  vi.spyOn(adaptation, "queue").mockResolvedValueOnce({ items: [{ id: "s1", period_id: "p1", person: "Попередній етап", stage: 1, status: "due" }] })
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const router = createMemoryRouter([{ path: "/", element: <AdaptationQueue initiallyOpen /> }]);
  render(<RouterProvider router={router} />);
  await screen.findByRole("button", { name: /Попередній етап/ });
  const filter = screen.getByRole("combobox");
  fireEvent.change(filter, { target: { value: "overdue" } });
  expect(screen.getByRole("combobox")).toBe(filter);
  expect(screen.queryByRole("button", { name: /Попередній етап/ })).toBeNull();
  expect(screen.getByText(/Попередній етап/).closest("[inert][aria-hidden=true]")).toBeTruthy();
  expect(screen.getByText(/показано попередні дані/).closest("[aria-busy=true]")).toBeTruthy();
  await act(async () => finish({ items: [] }));
  await screen.findByText("Етапів за цим відбором немає.");
  expect(filter.value).toBe("overdue");
});

it("labels an adaptation meeting with the name supplied by the calendar", () => {
  const row = { id: "event", activity_type: "adaptation", date: "2026-02-02", content: "Зустріч з адаптації" };
  expect(calendarEvent({ ...row, respondent_name: "Навчальний приклад" }, "Адаптація").title).toContain("Навчальний приклад");
  expect(calendarEvent(row, "Адаптація").title).toBe("Адаптація · Зустріч з адаптації");
});
