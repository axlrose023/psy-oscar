import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import BrowserNotes from "../src/components/BrowserNotes.jsx";
beforeEach(() => {
  const values = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    clear: () => values.clear(),
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("restores legacy notes only explicitly, appends to current notes, and preserves the original", async () => {
  localStorage.setItem("psy_notes", "Старі нотатки");
  localStorage.setItem("psy_notes:psychologist", "Нові нотатки");
  const user = userEvent.setup();
  render(<BrowserNotes userId="psychologist" />);
  expect(screen.getByRole("textbox").value).toBe("Нові нотатки");
  await user.click(
    screen.getByRole("button", { name: "Відновити попередні нотатки" }),
  );
  expect(screen.getByRole("textbox").value).toBe(
    "Нові нотатки\n\nСтарі нотатки",
  );
  expect(localStorage.getItem("psy_notes:psychologist")).toBe(
    "Нові нотатки\n\nСтарі нотатки",
  );
  expect(localStorage.getItem("psy_notes")).toBe("Старі нотатки");
  expect(localStorage.getItem("psy_notes:legacy_claimed_by")).toBe(
    "psychologist",
  );
  expect(
    screen.queryByRole("button", { name: "Відновити попередні нотатки" }),
  ).toBeNull();
});
it("does not offer legacy notes already claimed by another account", () => {
  localStorage.setItem("psy_notes", "Старі нотатки");
  localStorage.setItem("psy_notes:legacy_claimed_by", "another");
  render(<BrowserNotes userId="psychologist" />);
  expect(screen.getByRole("textbox").value).toBe("");
  expect(
    screen.queryByRole("button", { name: "Відновити попередні нотатки" }),
  ).toBeNull();
});
it("retains the visible draft after storage failure and retries without a false saved indicator", async () => {
  const write = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
    throw new Error("Quota exceeded");
  });
  const user = userEvent.setup();
  render(<BrowserNotes userId="psychologist" />);
  await user.type(screen.getByRole("textbox"), "Важливий текст");
  expect(screen.getByRole("textbox").value).toBe("Важливий текст");
  expect(screen.getByRole("alert").textContent).toContain(
    "Не вдалося зберегти",
  );
  expect(screen.getByRole("status").textContent).toBe("Не збережено");
  write.mockRestore();
  await user.click(
    screen.getByRole("button", { name: "Повторити збереження" }),
  );
  expect(localStorage.getItem("psy_notes:psychologist")).toBe("Важливий текст");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("does not overwrite unread existing notes when initial storage loading fails", async () => {
  localStorage.setItem("psy_notes:psychologist", "Збережені раніше нотатки");
  const read = vi.spyOn(localStorage, "getItem").mockImplementation(() => {
    throw new Error("Storage blocked");
  });
  const write = vi.spyOn(localStorage, "setItem");
  const user = userEvent.setup();
  render(<BrowserNotes userId="psychologist" />);
  expect(screen.getByRole("textbox").disabled).toBe(true);
  expect(write).not.toHaveBeenCalled();
  read.mockRestore();
  await user.click(
    screen.getByRole("button", { name: "Повторити завантаження" }),
  );
  expect(screen.getByRole("textbox").value).toBe("Збережені раніше нотатки");
  expect(write).not.toHaveBeenCalled();
});
