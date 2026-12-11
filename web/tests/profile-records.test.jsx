import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { users } from "../src/api/index.js";
import ProfilePage from "../src/pages/Profile.jsx";

vi.mock("../src/api/index.js", async (importOriginal) => {
  const api = await importOriginal();
  return { ...api, users: { ...api.users, me: vi.fn(), addMyCourse: vi.fn() } };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("retries a failed profile read without offering to save an empty profile", async () => {
  const user = userEvent.setup();
  users.me.mockRejectedValueOnce(new Error("Помилка завантаження"))
    .mockResolvedValueOnce({ first_name: "Демо", role: "psychologist" });
  render(<ProfilePage />);
  expect((await screen.findByRole("alert")).textContent).toContain("Помилка завантаження");
  expect(screen.queryByRole("button", { name: "Зберегти профіль" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Повторити" }));
  expect((await screen.findByLabelText("Ім'я")).value).toBe("Демо");
});

it("keeps a pending profile edit while saving a separate course, including zero hours", async () => {
  const user = userEvent.setup();
  users.me.mockResolvedValue({ id: "staff", courses: [] });
  users.addMyCourse.mockResolvedValue({ id: "course", institution: "Заклад", ect_hours: 0 });
  render(<ProfilePage />);
  const position = await screen.findByLabelText("Посада");
  await user.type(position, "Психолог");
  await user.click(screen.getByRole("button", { name: /Додаткові дані/ }));
  const section = within(screen.getByRole("heading", { name: "Курси" }).closest("section"));
  await user.click(section.getByRole("button", { name: /Додати/ }));
  await user.type(section.getByLabelText(/Організація/), "Заклад");
  await user.type(section.getByLabelText("Години"), "0");
  await user.click(section.getByRole("button", { name: "Зберегти" }));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Зберегти" }));
  await section.findByText(/0 год\./);
  expect(users.addMyCourse).toHaveBeenCalledWith(expect.objectContaining({ ect_hours: 0 }));
  expect(position.value).toBe("Психолог");
});
