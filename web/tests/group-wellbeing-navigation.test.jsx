import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { groupWellbeing } from "../src/api/index.js";
import GroupWellbeing from "../src/pages/GroupWellbeing.jsx";

vi.mock("../src/api/index.js", () => ({
  groupWellbeing: { form: vi.fn(), submit: vi.fn() },
}));

afterEach(cleanup);

it("opens a second invitation in the same tab with a clean answer sheet", async () => {
  const first = "a".repeat(64);
  const second = "b".repeat(64);
  const path = "/group-wellbeing";
  groupWellbeing.form.mockResolvedValue({
    title: "Навчальна анкета",
    questions: [{ id: "q", text: "Запитання", options: ["Так", "Ні"] }],
  });
  const router = createMemoryRouter([{ path, element: <GroupWellbeing /> }], {
    initialEntries: [path],
  });
  render(<RouterProvider router={router} />);
  expect(screen.getByText("Опитування недоступне")).toBeTruthy();
  await act(() => router.navigate(path + "#" + first));
  fireEvent.click(await screen.findByText("Почати"));
  fireEvent.click(screen.getByRole("radio", { name: "Так" }));

  await act(() => router.navigate(path + "#" + second));
  fireEvent.click(await screen.findByText("Почати"));
  expect(groupWellbeing.form).toHaveBeenLastCalledWith(second);
  expect(screen.getByRole("radio", { name: "Так" }).checked).toBe(false);
  expect(screen.getByRole("button", { name: "Надіслати анкету" }).disabled).toBe(true);
  expect(groupWellbeing.submit).not.toHaveBeenCalled();
});
