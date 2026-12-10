import DateField from "../src/components/DateField.jsx";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import useOverlayAccessibility from "../src/hooks/useOverlayAccessibility.js";
import ConfirmDialog from "../src/components/ConfirmDialog.jsx";

function DialogHarness() {
  useOverlayAccessibility();
  const [first, setFirst] = useState(false),
    [second, setSecond] = useState(false);
  return (
    <>
      <button onClick={() => setFirst(true)}>Відкрити форму</button>
      {first && (
        <ConfirmDialog
          title="Перша форма"
          onCancel={() => setFirst(false)}
          onConfirm={() => {}}
        >
          <button onClick={() => setSecond(true)}>
            Вкладене підтвердження
          </button>
        </ConfirmDialog>
      )}
      {second && (
        <ConfirmDialog
          title="Друга форма"
          onCancel={() => setSecond(false)}
          onConfirm={() => {}}
        />
      )}
    </>
  );
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it("traps keyboard focus in the top modal and restores it across stacked dialogs", async () => {
  // jsdom has no layout engine; mark the harness controls as visible for focus handling.
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(() => [
    { width: 1, height: 1 },
  ]);
  const user = userEvent.setup();
  render(<DialogHarness />);
  const trigger = screen.getByRole("button", { name: "Відкрити форму" });
  await user.click(trigger);
  const first = screen.getByRole("dialog", { name: "Перша форма" });
  await waitFor(() =>
    expect(document.activeElement).toBe(
      within(first).getByRole("button", { name: "Закрити" }),
    ),
  );
  await user.tab({ shift: true });
  expect(document.activeElement).toBe(
    within(first).getByRole("button", { name: "Підтвердити" }),
  );
  await user.tab();
  expect(document.activeElement).toBe(
    within(first).getByRole("button", { name: "Закрити" }),
  );
  const nested = within(first).getByRole("button", {
    name: "Вкладене підтвердження",
  });
  await user.click(nested);
  const second = screen.getByRole("dialog", { name: "Друга форма" });
  await waitFor(() =>
    expect(document.activeElement).toBe(
      within(second).getByRole("button", { name: "Закрити" }),
    ),
  );
  expect(first.getAttribute("aria-modal")).toBe("false");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(nested));
  expect(screen.queryByRole("dialog", { name: "Друга форма" })).toBeNull();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});

function CalendarHarness() {
  useOverlayAccessibility();
  const [open, setOpen] = useState(true),
    [date, setDate] = useState("2026-11-16");
  return (
    open && (
      <ConfirmDialog
        title="Форма з датою"
        onCancel={() => setOpen(false)}
        onConfirm={() => {}}
      >
        <DateField value={date} onChange={setDate} />
      </ConfirmDialog>
    )
  );
}
it("closes the open calendar on Escape before closing its parent form", async () => {
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(() => [
    { width: 1, height: 1 },
  ]);
  const user = userEvent.setup();
  render(<CalendarHarness />);
  await user.click(screen.getByRole("button", { name: "Відкрити календар" }));
  await user.click(screen.getByRole("textbox"));
  await user.keyboard("{Escape}");
  expect(screen.getByRole("dialog", { name: "Форма з датою" })).toBeTruthy();
  expect(document.querySelector(".datefield-pop")).toBeNull();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});
