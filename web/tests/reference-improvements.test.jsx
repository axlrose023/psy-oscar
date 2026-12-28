import { useState } from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import RespondentPicker from "../src/components/RespondentPicker.jsx";
import { users } from "../src/api/index.js";
vi.mock("../src/api/index.js", () => ({
  users: { get: vi.fn(), list: vi.fn() },
}));
const person = (id, last_name) => ({ id, last_name, first_name: "ДЕМО" });
function pending() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function Picker({ activeOnly = false }) {
  const [value, setValue] = useState("");
  return (
    <>
      <RespondentPicker
        value={value}
        onChange={setValue}
        activeOnly={activeOnly}
      />
      <output aria-label="Обраний ідентифікатор">{value}</output>
    </>
  );
}
beforeEach(() => vi.resetAllMocks());
afterEach(() => cleanup());
it("does not show stale people when a slower previous search finishes last", async () => {
  const old = pending(),
    current = pending();
  users.list
    .mockReturnValueOnce(old.promise)
    .mockReturnValueOnce(current.promise);
  const user = userEvent.setup();
  render(<Picker />);
  const input = screen.getByRole("combobox", { name: "Респондент" });
  await user.type(input, "А");
  await waitFor(() => expect(users.list).toHaveBeenCalledTimes(1));
  await user.clear(input);
  await user.type(input, "Б");
  await waitFor(() => expect(users.list).toHaveBeenCalledTimes(2));
  await act(async () =>
    current.resolve({ items: [person("new", "Новий")], total: 1 }),
  );
  expect(await screen.findByRole("option", { name: /Новий/ })).toBeTruthy();
  await act(async () =>
    old.resolve({ items: [person("old", "Застарілий")], total: 1 }),
  );
  expect(screen.queryByRole("option", { name: /Застарілий/ })).toBeNull();
  await user.keyboard("{Enter}");
  expect(
    screen.getByRole("status", { name: "Обраний ідентифікатор" }).textContent,
  ).toBe("new");
});
it("shows network failure separately from no matches, retries, and supports keyboard choice", async () => {
  users.list
    .mockRejectedValueOnce(new Error("Мережа недоступна"))
    .mockResolvedValueOnce({
      items: [person("one", "Перший"), person("two", "Другий")],
      total: 45,
    });
  const user = userEvent.setup();
  render(<Picker activeOnly />);
  await user.type(screen.getByRole("combobox", { name: "Респондент" }), "Демо");
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Мережа недоступна",
  );
  expect(screen.queryByText(/Нікого не знайдено/)).toBeNull();
  await user.click(screen.getByRole("button", { name: "Повторити" }));
  await screen.findByRole("option", { name: /Другий/ });
  expect(screen.getByText(/Показано 2 із 45/)).toBeTruthy();
  expect(users.list).toHaveBeenLastCalledWith(
    expect.objectContaining({ is_active: true, is_archived: false }),
  );
  const input = screen.getByRole("combobox", { name: "Респондент" });
  await user.click(input);
  await user.keyboard("{ArrowDown}{Enter}");
  expect(
    screen.getByRole("status", { name: "Обраний ідентифікатор" }).textContent,
  ).toBe("two");
});
it("updates an externally changed selection and ignores the previous profile request", async () => {
  const old = pending();
  users.get
    .mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce(person("two", "Поточний"));
  const { rerender } = render(
    <RespondentPicker value="one" onChange={() => {}} disabled />,
  );
  rerender(<RespondentPicker value="two" onChange={() => {}} disabled />);
  expect(await screen.findByText(/Поточний/)).toBeTruthy();
  await act(async () => old.resolve(person("one", "Попередній")));
  expect(screen.queryByText(/Попередній/)).toBeNull();
});
it("never selects a stale suggestion after typing back to a previous query", async () => {
  const user = userEvent.setup();
  users.list.mockResolvedValueOnce({ items: [person("one", "Демо")], total: 1 })
    .mockRejectedValueOnce(Object.assign(new Error("Відмовлено"), { status: 403 }));
  render(<Picker />);
  const input = screen.getByRole("combobox");
  await user.type(input, "Дем");
  await screen.findByRole("option");
  await user.keyboard("о{Backspace}{Enter}");
  expect(screen.queryByRole("option")).toBeNull();
  expect(screen.getByLabelText("Обраний ідентифікатор").textContent).toBe("");
  expect((await screen.findByRole("alert")).textContent).toContain("Відмовлено");
  expect(document.activeElement).toBe(input);
});

it("opens an empty optional picker without treating undefined as a selected person", () => {
  render(<RespondentPicker onChange={() => {}} required={false} />);
  expect(
    screen
      .getByRole("combobox", { name: "Респондент" })
      .getAttribute("aria-required"),
  ).toBe("false");
});


it("reaches the next page even when every person on the first is already selected", async () => {
  const change = vi.fn();
  users.list.mockImplementation(async ({ page }) => ({
    items: page === 1 ? [person("added", "Доданий")] : [person("last", "Потрібний")], total: 2,
  }));
  const user = userEvent.setup();
  render(<RespondentPicker excludeIds={["added"]} onChange={change} pageSize={1} />);
  const input = screen.getByRole("combobox");
  await user.type(input, "Демо");
  await user.click(await screen.findByRole("button", { name: "Далі" }));
  await screen.findByRole("option", { name: /Потрібний/ });
  await user.keyboard("{Enter}");
  expect(change).toHaveBeenCalledWith("last");
});
