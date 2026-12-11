import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { workspace } from "../src/api/index.js";
import BrowserNotes from "../src/components/BrowserNotes.jsx";
import WorkspaceOrganizer from "../src/components/WorkspaceOrganizer.jsx";

vi.mock("../src/api/index.js", () => ({
  workspace: { note: vi.fn(), saveNote: vi.fn(), activity: vi.fn() },
}));

function storage() {
  const values = new Map();
  return {
    getItem: vi.fn((key) => values.get(key) ?? null),
    setItem: vi.fn((key, value) => values.set(key, String(value))),
    removeItem: vi.fn((key) => values.delete(key)),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("localStorage", storage());
  vi.stubGlobal("sessionStorage", storage());
  workspace.note.mockResolvedValue({ version: 0, text: "" });
  workspace.saveNote.mockImplementation(async (_id, { version, text }) => ({
    version: version + 1,
    text,
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("imports an identified browser copy and retires it only after acknowledgement", async () => {
  localStorage.setItem("psy_notes:A", "Підготуватися до зустрічі");
  localStorage.setItem("psy_notes:B", "Інша особа");
  localStorage.setItem("psy_notes", "Без автора");
  workspace.saveNote.mockRejectedValueOnce(new Error("offline"));
  render(<BrowserNotes userId="A" />);
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Початковий текст збережено",
  );
  expect(localStorage.getItem("psy_notes:A")).toBe("Підготуватися до зустрічі");
  await userEvent.click(
    screen.getByRole("button", { name: "Додати до збережених нотаток" }),
  );
  expect(screen.getByRole("textbox").value).toBe("Підготуватися до зустрічі");
  expect(localStorage.getItem("psy_notes:A")).toBe("Підготуватися до зустрічі");
  expect(localStorage.getItem("psy_organizer_imported:A")).toBe(
    "Підготуватися до зустрічі",
  );
  expect(localStorage.getItem("psy_notes:B")).toBe("Інша особа");
  expect(localStorage.getItem("psy_notes")).toBe("Без автора");
});

it("never displays or imports the unowned legacy text or another account's draft", async () => {
  localStorage.setItem("psy_notes", "Без автора");
  localStorage.setItem("psy_notes:B", "Інша особа");
  sessionStorage.setItem(
    "psy_organizer_draft:B",
    JSON.stringify({ version: 0, text: "Чернетка" }),
  );
  const view = render(<BrowserNotes userId="A" />);
  expect((await screen.findByRole("textbox")).value).toBe("");
  expect(workspace.saveNote).not.toHaveBeenCalled();
  localStorage.setItem("psy_notes:legacy_claimed_by", "C");
  view.rerender(<BrowserNotes userId="C" />);
  expect((await screen.findByRole("textbox")).value).toBe("Без автора");
  expect(workspace.saveNote).toHaveBeenCalledWith("C", {
    version: 0,
    text: "Без автора",
  });
});

it("requires a deliberate merge when both the server and this browser have notes", async () => {
  workspace.note.mockResolvedValue({ version: 4, text: "Збережена версія" });
  localStorage.setItem("psy_notes:A", "Попередні");
  render(<BrowserNotes userId="A" />);
  expect((await screen.findByRole("textbox")).value).toBe("Збережена версія");
  expect(workspace.saveNote).not.toHaveBeenCalled();
  await userEvent.click(
    screen.getByRole("button", { name: "Додати до збережених нотаток" }),
  );
  expect(workspace.saveNote).toHaveBeenCalledWith("A", {
    version: 4,
    text: "Збережена версія\n\nПопередні",
  });
});

it("keeps the original source for older clients and detects a later edit to that source", async () => {
  localStorage.setItem("psy_notes:A", "Перший текст");
  localStorage.setItem("psy_organizer_imported:A", "Перший текст");
  workspace.note.mockResolvedValue({
    version: 3,
    text: "Нові нотатки з сервера",
  });
  const first = render(<BrowserNotes userId="A" />);
  expect((await screen.findByRole("textbox")).value).toBe(
    "Нові нотатки з сервера",
  );
  expect(
    screen.queryByRole("button", { name: "Додати до збережених нотаток" }),
  ).toBeNull();
  first.unmount();
  localStorage.setItem("psy_notes:A", "Зміна зі старої версії");
  render(<BrowserNotes userId="A" />);
  await userEvent.click(
    await screen.findByRole("button", { name: "Додати до збережених нотаток" }),
  );
  expect(workspace.saveNote).toHaveBeenLastCalledWith("A", {
    version: 3,
    text: "Нові нотатки з сервера\n\nЗміна зі старої версії",
  });
  expect(localStorage.getItem("psy_notes:A")).toBe("Зміна зі старої версії");
});

it("ignores an earlier account's pending read after the active user changes", async () => {
  let finish;
  workspace.note.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  localStorage.setItem("psy_notes:A", "Перший автор");
  const view = render(<BrowserNotes userId="A" />);
  view.rerender(<BrowserNotes userId="B" />);
  expect((await screen.findByRole("textbox")).value).toBe("");
  finish({ version: 0, text: "" });
  await Promise.resolve();
  expect(workspace.saveNote).not.toHaveBeenCalled();
  expect(screen.getByRole("textbox").value).toBe("");
});

it("restores the draft after navigation and keeps both versions on a conflict", async () => {
  const user = userEvent.setup();
  const view = render(<BrowserNotes userId="A" />);
  await user.type(await screen.findByRole("textbox"), "Мій текст");
  view.unmount();
  render(<BrowserNotes userId="A" />);
  expect((await screen.findByRole("textbox")).value).toBe("Мій текст");
  workspace.saveNote.mockRejectedValueOnce(
    Object.assign(new Error(), { status: 409 }),
  );
  workspace.note.mockResolvedValueOnce({ version: 1, text: "Інший браузер" });
  await user.click(screen.getByRole("button", { name: "Зберегти нотатки" }));
  expect(await screen.findByText("Інший браузер")).toBeTruthy();
  expect(screen.getByRole("textbox").value).toBe("Мій текст");
  expect(workspace.saveNote).toHaveBeenCalledTimes(1);
  await user.click(
    screen.getByRole("button", { name: "Зберегти мій текст після звірки" }),
  );
  expect(workspace.saveNote).toHaveBeenLastCalledWith("A", {
    version: 1,
    text: "Мій текст",
  });
  expect(sessionStorage.getItem("psy_organizer_draft:A")).toBeNull();
});

it("cannot start an import or edit if the authenticated read failed", async () => {
  localStorage.setItem("psy_notes:A", "Старий текст");
  workspace.note.mockRejectedValueOnce(new Error("offline"));
  render(<BrowserNotes userId="A" />);
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(workspace.saveNote).not.toHaveBeenCalled();
  await userEvent.click(
    screen.getByRole("button", { name: "Повторити завантаження" }),
  );
  expect((await screen.findByRole("textbox")).value).toBe("Старий текст");
});

it("uses account-scoped period preferences and the same saying on reopening", async () => {
  const data = {
    as_of: "2026-12-11",
    team: false,
    items: [{ id: "A", week: 1, month: 3, year: 7 }],
  };
  workspace.activity.mockResolvedValue(data);
  const view = render(<WorkspaceOrganizer userId="A" />);
  const quote = screen.getByLabelText("Вислів дня").textContent;
  await userEvent.selectOptions(await screen.findByRole("combobox"), "month");
  expect(screen.getByText("3")).toBeTruthy();
  expect(screen.queryByText("За психологами")).toBeNull();
  expect(localStorage.getItem("psy_organizer_period:A")).toBe("month");
  view.unmount();
  render(<WorkspaceOrganizer userId="A" />);
  expect((await screen.findByRole("combobox")).value).toBe("month");
  expect(screen.getByLabelText("Вислів дня").textContent).toBe(quote);
  workspace.activity.mockResolvedValue({
    ...data,
    team: true,
    items: [...data.items, { id: "B", name: "Колега", day: 2 }],
  });
  window.dispatchEvent(new Event("oscar:day-updated"));
  await waitFor(() => expect(screen.getByText("За психологами")).toBeTruthy());
});
