import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { groupWellbeing } from "../src/api/index.js";
import GroupWellbeing from "../src/pages/GroupWellbeing.jsx";

vi.mock("../src/api/index.js", () => ({
  groupWellbeing: { form: vi.fn(), submit: vi.fn() },
}));

afterEach(cleanup);
beforeEach(() => vi.resetAllMocks());

it("focuses the next question and exposes a single retry at the final action", async () => {
  const user = userEvent.setup();
  const code = "c".repeat(64);
  const path = "/group-wellbeing";
  groupWellbeing.form.mockResolvedValue({
    title: "Навчальна анкета",
    questions: Array.from({ length: 6 }, (_, index) => ({
      id: String(index),
      text: `Синтетичне запитання ${index + 1}`,
      options: ["Так", "Ні"],
    })),
  });
  groupWellbeing.submit.mockRejectedValueOnce(new Error("Немає зв’язку"))
    .mockResolvedValueOnce({ submitted: true });
  const router = createMemoryRouter([{ path, element: <GroupWellbeing /> }], {
    initialEntries: [path + "#" + code],
  });
  render(<RouterProvider router={router} />);
  fireEvent.click(await screen.findByRole("button", { name: "Почати" }));
  for (let position = 1; position <= 6; position += 1) {
    const heading = screen.getByRole("heading", { name: `Синтетичне запитання ${position}` });
    expect(document.activeElement).toBe(heading);
    expect(heading.getAttribute("aria-describedby")).toBe("wellbeing-question-position");
    const radio = screen.getByRole("radio", { name: "Так" });
    fireEvent.click(radio);
    expect(document.activeElement).toBe(heading);
    fireEvent.click(screen.getByRole("button", { name: position < 6 ? "Далі" : "Надіслати анкету" }));
  }
  const retry = await screen.findByRole("button", { name: "Повторити надсилання" });
  expect(document.activeElement).toBe(retry);
  expect(screen.queryByRole("button", { name: "Надіслати анкету" })).toBeNull();
  const alternative = screen.getByRole("radio", { name: "Ні" });
  expect(alternative.matches(":disabled")).toBe(true);
  await user.click(alternative);
  expect(screen.getByRole("radio", { name: "Так" }).checked).toBe(true);
  await user.click(retry);
  const done = await screen.findByRole("heading", { name: "Анкету прийнято" });
  expect(document.activeElement).toBe(done);
  const answers = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  expect(groupWellbeing.submit.mock.calls).toEqual([[code, answers], [code, answers]]);
});

it("opens a second invitation in the same tab with a clean answer sheet", async () => {
  const first = "a".repeat(64);
  const second = "b".repeat(64);
  const path = "/group-wellbeing";
  groupWellbeing.form.mockResolvedValue({
    title: "Навчальна анкета",
    questions: [{ id: "q", text: "Запитання", options: ["Так", "Ні"] }],
  });
  let resolveFirst;
  groupWellbeing.submit.mockImplementationOnce(() => new Promise((resolve) => {
    resolveFirst = resolve;
  }));
  const router = createMemoryRouter([{ path, element: <GroupWellbeing /> }], {
    initialEntries: [path],
  });
  render(<RouterProvider router={router} />);
  expect(screen.getByText("Опитування недоступне")).toBeTruthy();
  await act(() => router.navigate(path + "#" + first));
  fireEvent.click(await screen.findByText("Почати"));
  fireEvent.click(screen.getByRole("radio", { name: "Так" }));
  fireEvent.click(screen.getByRole("button", { name: "Надіслати анкету" }));

  await act(() => router.navigate(path + "#" + second));
  fireEvent.click(await screen.findByText("Почати"));
  await act(() => resolveFirst({ submitted: true }));
  expect(groupWellbeing.form).toHaveBeenLastCalledWith(second);
  expect(screen.getByRole("radio", { name: "Так" }).checked).toBe(false);
  expect(screen.getByRole("button", { name: "Надіслати анкету" }).disabled).toBe(true);
  expect(groupWellbeing.submit.mock.calls).toEqual([[first, { q: 0 }]]);
});

it.each([
  [409, "Збір відповідей уже завершено."],
  [404, "Посилання на опитування недійсне. Зверніться до організатора."],
  [422, "Дайте допустиму відповідь на кожне запитання"],
])("handles submit status %s at the current invitation", async (status, message) => {
  const user = userEvent.setup();
  const code = "c".repeat(64);
  const path = "/group-wellbeing";
  groupWellbeing.form.mockResolvedValue({
    title: "Навчальна анкета",
    questions: [{ id: "q", text: "Запитання", options: ["Так", "Ні"] }],
  });
  groupWellbeing.submit.mockRejectedValueOnce(
    Object.assign(new Error(message), { status }),
  ).mockResolvedValueOnce({ submitted: true });
  const router = createMemoryRouter([{ path, element: <GroupWellbeing /> }], {
    initialEntries: [path + "#" + code],
  });
  render(<RouterProvider router={router} />);
  await user.click(await screen.findByRole("button", { name: "Почати" }));
  await user.click(screen.getByRole("radio", { name: "Так" }));
  await user.click(screen.getByRole("button", { name: "Надіслати анкету" }));
  if (status === 422) {
    expect((await screen.findByRole("alert")).textContent).toBe(message);
    expect(screen.getByRole("radio", { name: "Так" }).checked).toBe(true);
    await user.click(screen.getByRole("radio", { name: "Ні" }));
    await user.click(screen.getByRole("button", { name: "Надіслати анкету" }));
    await screen.findByRole("heading", { name: "Анкету прийнято" });
    expect(groupWellbeing.submit.mock.calls).toEqual([[code, { q: 0 }], [code, { q: 1 }]]);
  } else {
    const heading = await screen.findByRole("heading", { name: "Опитування недоступне" });
    expect(document.activeElement).toBe(heading);
    expect(screen.getByText(message)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(groupWellbeing.submit.mock.calls).toEqual([[code, { q: 0 }]]);
  }
});
