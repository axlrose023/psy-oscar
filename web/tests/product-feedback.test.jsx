import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { feedbackSession, productFeedbackApi } from "../src/api/index.js";
import { FeedbackButton, FeedbackDashboardInvite, ProductFeedback } from "../src/components/ProductFeedback.jsx";
import FeedbackInbox from "../src/pages/FeedbackInbox.jsx";
import useOverlayAccessibility from "../src/hooks/useOverlayAccessibility.js";

vi.mock("../src/api/index.js", () => ({
  feedbackSession: vi.fn(),
  productFeedbackApi: { submit: vi.fn(), inbox: vi.fn() },
}));

beforeEach(() => {
  const values = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Harness({ binding, accountId, dashboard }) {
  useOverlayAccessibility();
  return (
    <ProductFeedback key={accountId} accountId={accountId} binding={binding}>
      <FeedbackButton />
      {dashboard && <FeedbackDashboardInvite />}
    </ProductFeedback>
  );
}

function App({ binding = "owner-a", accountId = "psychologist-a", dashboard }) {
  return <MemoryRouter initialEntries={[dashboard ? "/" : "/selection/case-code?name=not-for-feedback"]}>
    <Harness binding={binding} accountId={accountId} dashboard={dashboard} />
  </MemoryRouter>;
}

it("keeps the inbox header and an inert preview until the next page arrives", async () => {
  let finish;
  productFeedbackApi.inbox.mockResolvedValueOnce({ items: [{ id: "first", module: "calendar", message: "Перший відгук", created_at: "2026-12-10T10:00:00Z" }], next_cursor: "older" })
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const user = userEvent.setup();
  render(<FeedbackInbox />);
  await screen.findByText("Перший відгук");
  const heading = screen.getByRole("heading", { name: "Вхідні Oscar" });
  await user.click(screen.getByRole("button", { name: "Наступна сторінка" }));
  expect(screen.getByRole("heading", { name: "Вхідні Oscar" })).toBe(heading);
  expect(screen.getByText("Перший відгук").closest("[inert][aria-hidden=true]")).toBeTruthy();
  expect(screen.getByText(/показано попередні дані/).closest("[aria-busy=true]")).toBeTruthy();
  await act(async () => finish({ items: [], next_cursor: null }));
  await screen.findByText("Відгуків поки немає.");
  expect(screen.queryByText("Перший відгук")).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("group", { name: "Відгуки" }));
});

it("retains an empty inbox page while returning to the previous page", async () => {
  let finish;
  const item = { id: "first", module: "calendar", message: "Перший відгук", created_at: "2026-12-10T10:00:00Z" };
  productFeedbackApi.inbox.mockResolvedValueOnce({ items: [item], next_cursor: "older" })
    .mockResolvedValueOnce({ items: [], next_cursor: null })
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const user = userEvent.setup();
  render(<FeedbackInbox />);
  await screen.findByText("Перший відгук");
  await user.click(screen.getByRole("button", { name: "Наступна сторінка" }));
  const empty = await screen.findByText("Відгуків поки немає.");
  await user.click(screen.getByRole("button", { name: "Попередня сторінка" }));
  expect(empty.isConnected).toBe(true);
  expect(empty.closest("[inert][aria-hidden=true]")).toBeTruthy();
  await act(async () => finish({ items: [item], next_cursor: "older" }));
  expect(await screen.findByText("Перший відгук")).toBeTruthy();
});

it("retains an uncertain draft, retries exactly and restores focus after success", async () => {
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{ width: 1, height: 1 }]);
  feedbackSession.mockReturnValue("session-a");
  productFeedbackApi.submit.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ id: "saved" });
  const user = userEvent.setup();
  render(<App />);
  const trigger = screen.getByRole("button", { name: "Відгук" });
  await user.click(trigger);
  const input = screen.getByRole("textbox", { name: "Опис" });
  await waitFor(() => expect(document.activeElement).toBe(input));
  expect(screen.getByRole("combobox", { name: "Розділ" }).value).toBe("ppv");
  await user.type(input, "Поверніть фільтр.");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  await user.click(trigger);
  await user.click(screen.getByRole("button", { name: "Надіслати" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Текст залишився");
  expect(screen.getByRole("textbox", { name: "Опис" }).value).toBe("Поверніть фільтр.");
  const payload = productFeedbackApi.submit.mock.calls[0][0];
  expect(payload).toEqual({
    binding: "owner-a", request_id: expect.any(String), module: "ppv", message: "Поверніть фільтр.",
  });
  await user.click(screen.getByRole("button", { name: "Спробувати ще раз" }));
  expect(productFeedbackApi.submit.mock.calls[1][0]).toBe(payload);
  await user.click(await screen.findByRole("button", { name: "Повернутися до роботи" }));
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  await user.click(trigger);
  expect(screen.getByRole("textbox", { name: "Опис" }).value).toBe("");
});

it("rejects a stale binding and clears the draft when the session changes", async () => {
  feedbackSession.mockReturnValue("session-a");
  const user = userEvent.setup();
  const { rerender } = render(<App />);
  const trigger = screen.getByRole("button", { name: "Відгук" });
  await user.click(trigger);
  await user.type(screen.getByRole("textbox", { name: "Опис" }), "Зберігайте фільтр.");
  rerender(<App binding="owner-b" />);
  await user.click(screen.getByRole("button", { name: "Надіслати" }));
  expect(screen.getByRole("alert").textContent).toContain("змінено");
  expect(productFeedbackApi.submit).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Закрити", exact: true }));
  feedbackSession.mockReturnValue("session-b");
  await user.click(trigger);
  expect(screen.getByRole("textbox", { name: "Опис" }).value).toBe("");
});

it("offers one dashboard invite per account and postpones it for two days", async () => {
  const day = 86_400_000;
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  const user = userEvent.setup();
  const { unmount } = render(<App dashboard />);
  const invite = () => screen.queryByRole("button", { name: "Написати відгук" });
  expect(invite()).not.toBeNull();
  await user.click(screen.getByRole("button", { name: "Нагадайте пізніше" }));
  expect(invite()).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Відгук" }));
  unmount();

  clock.mockReturnValue(now + day);
  render(<App dashboard />);
  expect(invite()).toBeNull();
  cleanup();
  render(<App dashboard accountId="psychologist-b" />);
  expect(invite()).not.toBeNull();
  cleanup();
  clock.mockReturnValue(now + 2 * day);
  render(<App dashboard />);
  expect(invite()).not.toBeNull();
});

it("uses the same form from the dashboard and pauses the invite after confirmed delivery", async () => {
  const now = Date.now();
  vi.spyOn(Date, "now").mockReturnValue(now);
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{ width: 1, height: 1 }]);
  feedbackSession.mockReturnValue("session-a");
  productFeedbackApi.submit.mockResolvedValueOnce({ id: "saved" });
  const user = userEvent.setup();
  render(<App dashboard />);
  await user.click(screen.getByRole("button", { name: "Написати відгук" }));
  expect(screen.queryAllByRole("dialog")).toHaveLength(1);
  await user.type(screen.getByRole("textbox", { name: "Опис" }), "Покажіть наступний крок у справі.");
  await user.click(screen.getByRole("button", { name: "Надіслати" }));
  await user.click(await screen.findByRole("button", { name: "Повернутися до роботи" }));
  expect(screen.queryByRole("button", { name: "Написати відгук" })).toBeNull();
  expect(Number(localStorage.getItem("psy_workspace:psychologist-a:feedback-remind-at"))).toBe(now + 7 * 86_400_000);
  const trigger = screen.getByRole("button", { name: "Відгук" });
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  await user.click(trigger);
  expect(screen.getByRole("textbox", { name: "Опис" }).value).toBe("");
});
