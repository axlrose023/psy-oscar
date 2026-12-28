import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MantineProvider } from "@mantine/core";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { questionnaires, reporting, selection, testing, users } from "../src/api/index.js";
import { GuidanceHost, GuidanceProvider } from "../src/help/Guidance.jsx";
import { GuideContext } from "../src/help/guide-context.js";
import { ClinicalWorkflowContext } from "../src/lib/clinical-workflow.jsx";
import StableResults from "../src/components/StableResults.jsx";
import Reports from "../src/pages/Reports.jsx";
import RespondentReport from "../src/pages/RespondentReport.jsx";
import { CaseJournal } from "../src/pages/SelectionCases.jsx";
import * as downloads from "../src/lib/downloads.js";

const value = (visits, extra = {}) => ({
  title: "Центр", version: "v" + visits, people: visits, as_of: "2026-12-24T10:00:00Z", can_issue: true,
  counts: { events: 0, visits },
  rows: { events: [], visits: Array.from({ length: Math.min(50, visits) }, (_, i) => ({
    id: `${visits}-${i}`, date: "2026-12-01", title: `Прийом ${visits}-${i}`, url: "/care/visits/" + i,
  })) },
  ...extra,
});
const period = (name) => within(screen.getByRole("group", { name: "Швидкий вибір періоду" })).getByRole("button", { name });
const tile = () => screen.getByRole("button", { name: /^Прийоми/ });
const hint = () => screen.getByRole("complementary", { name: "Підказка" }).textContent;
const environment = { capabilities: { workspace: true } };

function open(element, entry, path, topic) {
  const router = createMemoryRouter([
    { path, element: (
      <ClinicalWorkflowContext.Provider value={{ enabled: true, available: true }}>
        <GuideContext.Provider value={{ show() {} }}>
          <GuidanceProvider ambient environment={environment} topic={topic} routeKey={path}>
            <GuidanceHost />{element}
          </GuidanceProvider>
        </GuideContext.Provider>
      </ClinicalWorkflowContext.Provider>
    ) },
    { path: "*", element: <p>Інший екран</p> },
  ], { initialEntries: [entry] });
  render(<MantineProvider env="test"><RouterProvider router={router} /></MantineProvider>);
  return router;
}
const openReport = (entry = "/reports?view=visits&sections=events,visits") => open(<Reports />, entry, "/reports", "reports");
const openPersonalReport = () => open(<Reports />, "/respondents/person/report/summary", "/respondents/:id/report/summary", "reports");
const refreshReport = () => screen.getByRole("button", { name: "Оновити звіт" });
const overview = () => screen.getByRole("region", { name: "Підсумки звіту" });
const copyRow = { id: "copy", number: "COPY-7", recipient: "Навчальний отримувач", issued: "2026-12-24T10:00:00Z" };
const prepare = () => screen.getByRole("button", { name: "Підготувати примірник" });
const printPdf = () => screen.getByRole("button", { name: "Друк КПС · PDF" });
const printFile = { data: "a", mime: "application/pdf", filename: "report.pdf" };
function deferPersonalPrint() {
  vi.spyOn(reporting, "personOptions").mockResolvedValue({
    can_view_summary: true, sections: ["events", "visits"], directions: ["ppv"],
  });
  let finish;
  const print = vi.spyOn(reporting, "printPerson")
    .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
    .mockResolvedValue(printFile);
  const save = vi.spyOn(downloads, "downloadBase64").mockImplementation(() => {});
  return { print, save, finish: () => act(async () => finish(printFile)) };
}

// Previews stay unanswered until a test resolves the wanted period.
let previews;
const answer = (index, result) => act(async () => previews[index].resolve(result));
const reject = (index, status) => act(async () =>
  previews[index].reject(Object.assign(new Error("Звіт недоступний"), { status })));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T10:00:00Z") });
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{ width: 5, height: 5 }]);
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Unexpected request")));
  previews = [];
  vi.spyOn(reporting, "options").mockResolvedValue({ head: true, psychologists: [], units: [] });
  vi.spyOn(reporting, "copies").mockResolvedValue([]);
  vi.spyOn(reporting, "preview").mockImplementation((filters) => new Promise((resolve, reject) => {
    previews.push({ filters, resolve, reject });
  }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps the report frame, section and guidance while a preset loads without showing previous data", async () => {
  const user = userEvent.setup();
  const router = openReport();
  await waitFor(() => expect(previews).toHaveLength(1));
  await answer(0, value(7));
  const overview = screen.getByRole("region", { name: "Підсумки звіту" });
  const metric = tile(), guidance = hint();
  expect(metric.textContent).toContain("7");

  await user.click(period("Тиждень"));
  expect(previews).toHaveLength(2);
  expect(previews[1].filters).toMatchObject({ start: "2026-12-21", end: "2026-12-27" });
  expect(Object.fromEntries(new URLSearchParams(router.state.location.search))).toMatchObject({
    from: "2026-12-21", to: "2026-12-27", view: "visits",
  });
  expect(document.activeElement).toBe(period("Тиждень"));
  expect(screen.getByRole("region", { name: "Підсумки звіту" })).toBe(overview);
  expect(tile()).toBe(metric);
  expect(metric.disabled).toBe(true);
  expect(metric.getAttribute("aria-pressed")).toBe("true");
  expect(overview.textContent).toContain("Формування…");
  expect(overview.textContent).not.toContain("7Підтверджено");
  expect(metric.textContent).not.toContain("7");
  expect(screen.queryByText(/^Прийом 7-/)).toBeNull();
  expect(screen.queryByRole("link", { name: /Відкрити запис/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Підготувати примірник" })).toBeNull();
  expect(hint()).toBe(guidance);

  await answer(1, value(2));
  expect(tile()).toBe(metric);
  expect(metric.disabled).toBe(false);
  expect(screen.getAllByText(/^Прийом 2-/)).toHaveLength(2);
  expect(overview.textContent).not.toContain("Формування…");
});

it("locks report records when paging back to an unresolved page and clears them on denial", async () => {
  const user = userEvent.setup();
  openReport();
  await waitFor(() => expect(previews).toHaveLength(1));
  await answer(0, value(151));
  const records = within(document.getElementById("report-records"));
  await user.click(records.getByText("Наступні"));
  expect(records.getByText("Прийом 151-0").closest("[inert]")).toBeTruthy();
  await answer(1, value(151, { rows: { visits: [{ id: "visit", title: "Сторінка два" }] } }));
  await user.click(records.getByText("Наступні"));
  await user.click(records.getByText("Попередні"));
  expect(records.getByText("Сторінка два").closest("[inert]")).toBeTruthy();
  await reject(3, 403);
  await answer(2, value(151));
  expect(records.queryByText("Сторінка два")).toBeNull();
  expect(records.queryByText("Прийом 151-0")).toBeNull();
});

it("keeps every lower section in place, neutral and at its settled height while a preset loads", async () => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function () {
    const height = this.matches(".report-copies-region") ? 112 : this.closest("#report-records") ? 23 : 5;
    return { width: 5, height, top: 0, left: 0, y: 0 };
  });
  reporting.options.mockResolvedValue({ head: true, can_issue: true, psychologists: [], units: [] });
  const zero = {
    title: "Центр", recovery_attendance: null, schedule_counts: { completed: 0, total: 0, percent: null },
    event_statuses: { completed: 0 }, training_hours: {}, named_screening: 0,
  };
  const user = userEvent.setup();
  openReport("/reports?sections=events,visits");
  await waitFor(() => expect(previews).toHaveLength(1));
  await answer(0, value(0, zero));
  const empty = "Для цієї області ще немає зареєстрованих примірників.";
  await screen.findByText(empty);
  const extra = screen.getByText("Додаткові показники").closest("details");
  const records = document.getElementById("report-records");
  const link = screen.getByRole("link", { name: "Зареєстровані примірники" });
  await user.click(within(extra).getByText("Додаткові показники"));
  expect(extra.open).toBe(true);
  reporting.copies.mockClear();
  let finishCopies;
  reporting.copies.mockImplementation(() => new Promise((resolve) => { finishCopies = resolve; }));
  const copiesRegion = document.querySelector(".report-copies-region");
  const reserved = (node) => node.getAttribute("aria-busy") && node.style.getPropertyValue("--settled-height");
  expect(reserved(copiesRegion)).toBeNull();

  await user.click(period("Місяць"));
  expect(screen.getByText("Додаткові показники").closest("details")).toBe(extra);
  expect(extra.open).toBe(true);
  expect(extra.textContent).toContain("– із –");
  expect(extra.textContent).not.toMatch(/\d/);
  expect(document.getElementById("report-records")).toBe(records);
  expect(within(records).getByRole("heading").textContent).toBe("Заходи календаря");
  expect(records.textContent).not.toContain("записів немає");
  expect(reserved(records.querySelector(".stable-results"))).toBe("23px");
  expect(screen.getByRole("link", { name: "Зареєстровані примірники" })).toBe(link);
  expect(within(overview()).getByRole("heading").textContent).toBe("Центр");
  expect(prepare().disabled).toBe(true);
  expect(screen.queryByText(empty)).toBeNull();
  expect(document.querySelector(".report-copies-region")).toBe(copiesRegion);
  expect(reserved(copiesRegion)).toBe("112px");
  expect(reporting.copies).not.toHaveBeenCalled();

  await answer(1, value(0, { ...zero, version: "next" }));
  expect(reporting.copies).toHaveBeenCalledTimes(1);
  expect(prepare().disabled).toBe(false);
  // The list is still loading here: its space must not grow or shrink before it settles.
  expect(document.querySelector(".report-copies-region")).toBe(copiesRegion);
  expect(reserved(copiesRegion)).toBe("112px");
  await act(async () => finishCopies([]));
  expect(screen.getByText(empty)).toBeTruthy();
  expect(reserved(copiesRegion)).toBeNull();
  expect(extra.open).toBe(true);
});

it("keeps the automatically opened section while its counts are unknown", async () => {
  const user = userEvent.setup();
  openReport("/reports?sections=events,visits");
  await waitFor(() => expect(previews).toHaveLength(1));
  await answer(0, value(7));
  const heading = () => document.getElementById("report-rows-heading").textContent;
  expect(heading()).toBe("Прийоми");
  await user.click(period("Місяць"));
  expect(heading()).toBe("Прийоми");
  expect(tile().getAttribute("aria-pressed")).toBe("true");
  await answer(1, value(2));
  expect(heading()).toBe("Прийоми");
});

it("keeps the copies heading, its focus and the opened figures across both answers of a period", async () => {
  reporting.copies.mockResolvedValue([copyRow]);
  const hours = (sum) => ({ counts: { training: 1 }, rows: { training: [] }, training_hours: { 45: { minutes: 45, sum, missing: 0 } } });
  const user = userEvent.setup();
  openReport("/reports?sections=training");
  await waitFor(() => expect(previews).toHaveLength(1));
  await answer(0, value(1, hours("3")));
  await screen.findByText(/COPY-7/);
  const heading = document.getElementById("report-copies");
  const extra = screen.getByText("Додаткові показники").closest("details");
  await user.click(within(extra).getByText("Додаткові показники"));
  let finishCopies;
  reporting.copies.mockImplementation(() => new Promise((resolve) => { finishCopies = resolve; }));
  await user.click(period("Місяць"));
  await user.click(screen.getByRole("link", { name: "Зареєстровані примірники" }));
  HTMLElement.prototype.scrollIntoView.mockClear();
  const kept = () => {
    expect(document.getElementById("report-copies")).toBe(heading);
    expect(document.activeElement).toBe(heading);
    expect(screen.getByText("Додаткові показники").closest("details")).toBe(extra);
    expect(extra.open).toBe(true);
  };
  kept();
  expect(extra.textContent).not.toMatch(/\d/);
  expect(screen.queryByText(/COPY-7/)).toBeNull();
  await answer(1, value(1, { ...hours("5"), version: "next" }));
  kept();
  expect(extra.textContent).toContain("5 навч. год");
  await act(async () => finishCopies([copyRow]));
  kept();
  expect(HTMLElement.prototype.scrollIntoView).not.toHaveBeenCalled();
  await user.click(period("Рік"));
  await answer(2, value(1, { ...hours("5"), training_hours: {}, version: "empty" }));
  expect(extra.isConnected && extra.open).toBe(true);
  expect(extra.textContent).toContain("ППсП · занять немає");
});

it("keeps a psychologist's heading and annual figures in one place whatever the period", async () => {
  reporting.options.mockResolvedValue({ head: false, psychologists: [{ id: "me", name: "Демо Психолог" }], units: [] });
  const own = { title: "Демо Психолог", can_issue: false };
  const user = userEvent.setup();
  openReport();
  await waitFor(() => expect(previews).toHaveLength(1));
  await answer(0, value(7, { ...own, workload: { year: 2026, lines: [{ label: "Прийоми", unit: "год", amount: 44 }] } }));
  const annual = screen.getByText(/Контроль службового навантаження/).closest("details");
  await user.click(within(annual).getByText(/Контроль службового навантаження/));
  await user.click(period("Місяць"));
  expect(within(overview()).getByRole("heading").textContent).toBe("Демо Психолог");
  expect(screen.getByText(/Контроль службового навантаження за 2026 рік/).closest("details")).toBe(annual);
  expect(annual.open).toBe(true);
  expect(annual.textContent).not.toContain("44");
  await answer(1, value(2, own));
  await user.click(within(annual).getByRole("button", { name: "Переглянути річну роботу" }));
  expect(previews[2].filters).toMatchObject({ start: "2026-01-01", end: "2026-12-31" });
});

it("does not bring data back when a refresh sent before a refusal succeeds", async () => {
  reporting.options.mockResolvedValue({ head: true, can_issue: true, psychologists: [], units: [] });
  const user = userEvent.setup();
  openReport();
  await waitFor(() => expect(previews).toHaveLength(1));
  await answer(0, value(51));
  await user.click(screen.getByRole("button", { name: "Наступні" }));
  await user.click(refreshReport());
  expect(previews).toHaveLength(3);
  reporting.copies.mockClear();
  await reject(1, 403);
  expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  await answer(2, value(51, { version: "late" }));
  expect(screen.queryByText(/^Прийом 51-/)).toBeNull();
  expect(tile().textContent).not.toContain("51");
  expect(screen.getByRole("alert").textContent).toContain("Звіт недоступний");
  expect(prepare().disabled).toBe(true);
  expect(reporting.copies).not.toHaveBeenCalled();
  await user.click(refreshReport());
  await answer(3, value(2));
  expect(screen.getAllByText(/^Прийом 2-/)).toHaveLength(2);
  expect(prepare().disabled).toBe(false);
});

const original = { ...copyRow, superseded: false };
const submitCopy = () => screen.getByRole("button", { name: "Видати примірник" });
async function startRevision(user) {
  reporting.copies.mockResolvedValue([original]);
  openReport();
  await waitFor(() => expect(previews).toHaveLength(1));
  await answer(0, value(7));
  await user.click(await screen.findByRole("button", { name: "Нова редакція" }));
  await user.type(screen.getByLabelText("Реєстраційний номер"), "TEST-8");
  await user.type(screen.getByLabelText("Підстава нової редакції"), "Уточнення");
  return document.querySelector(".report-issue");
}

it("blocks a revision until the current copies confirm its source and preserves input on an explicit switch", async () => {
  const user = userEvent.setup();
  const issue = vi.spyOn(reporting, "issue").mockResolvedValue({ number: "TEST-8" });
  const form = await startRevision(user);
  let finish;
  reporting.copies.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await user.click(refreshReport());
  await answer(1, value(7));
  expect(submitCopy().disabled).toBe(true);
  fireEvent.submit(form);
  expect(issue).not.toHaveBeenCalled();
  const latest = { ...original, number: "COPY-9", id: "latest", previous_id: original.id };
  await act(async () => finish([latest, { ...original, superseded: true }]));
  expect(submitCopy().disabled).toBe(true);
  expect(within(form).getByRole("status").textContent).toContain("Є новіша редакція");
  fireEvent.submit(form);
  expect(issue).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: /Взяти за основу № COPY-9/ }));
  await user.click(submitCopy());
  expect(issue).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({
    previous_id: latest.id, recipient: original.recipient, number: "TEST-8", reason: "Уточнення",
  }));
});

it.each([["absent", []], ["without a replacement flag", [copyRow]]])(
  "blocks a source %s and preserves the draft through a failed read and retry",
  async (_, rows) => {
    const user = userEvent.setup();
    const issue = vi.spyOn(reporting, "issue").mockResolvedValue({ number: "TEST-8" });
    const form = await startRevision(user);
    reporting.copies.mockResolvedValueOnce(rows)
      .mockRejectedValueOnce(Object.assign(new Error("Немає зв’язку"), { status: 503 }));
    await user.click(refreshReport());
    await answer(1, value(7));
    expect(within(form).getByRole("status").textContent).toContain("на цій сторінці");
    expect(submitCopy().disabled).toBe(true);
    fireEvent.submit(form);
    await user.click(refreshReport());
    await answer(2, value(7));
    expect(submitCopy().disabled).toBe(true);
    fireEvent.submit(form);
    expect(issue).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Повторити" }));
    expect(submitCopy().disabled).toBe(false);
    await user.click(submitCopy());
    expect(issue).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({
      previous_id: original.id, number: "TEST-8", reason: "Уточнення",
    }));
  },
);

it("rechecks the previous copy on a registration conflict and closes the form on denied access", async () => {
  const user = userEvent.setup();
  const issue = vi.spyOn(reporting, "issue")
    .mockRejectedValueOnce(Object.assign(new Error("Конфлікт"), { status: 409 }))
    .mockRejectedValueOnce(Object.assign(new Error("Доступ закрито"), { status: 403 }));
  const form = await startRevision(user);
  reporting.copies.mockResolvedValueOnce([{ ...original, superseded: true }]);
  await user.click(submitCopy());
  expect(submitCopy().disabled).toBe(true);
  fireEvent.submit(form);
  expect(issue).toHaveBeenCalledOnce();
  await user.click(screen.getByRole("button", { name: "Скасувати" }));
  await user.click(refreshReport());
  await answer(1, value(7));
  await user.click(screen.getByRole("button", { name: "Нова редакція" }));
  await user.type(screen.getByLabelText("Реєстраційний номер"), "TEST-10");
  await user.type(screen.getByLabelText("Підстава нової редакції"), "Уточнення");
  await user.click(submitCopy());
  expect(screen.queryByLabelText("Отримувач")).toBeNull();
  expect(document.activeElement).toBe(document.getElementById("report-copies"));
  expect(screen.queryByText(/COPY-7/)).toBeNull();
  expect(prepare().disabled).toBe(true);
  await user.click(screen.getByRole("button", { name: "Оновити список" }));
  expect(prepare().disabled).toBe(false);
});

it.each([
  { withdraw: false, moved: false }, { withdraw: false, moved: true },
  { withdraw: true, moved: false }, { withdraw: true, moved: true },
])("keeps focus in the toolbar on refresh (withdraw: $withdraw, moved: $moved)", async ({ withdraw, moved }) => {
  const user = userEvent.setup();
  const form = await startRevision(user);
  const button = refreshReport();
  button.focus();
  await user.keyboard(" ");
  expect(button.disabled).toBe(false);
  expect(button.getAttribute("aria-disabled")).toBe("true");
  expect(document.activeElement).toBe(button);
  await user.keyboard("{Enter}");
  expect(previews).toHaveLength(2);
  if (moved) period("Тиждень").focus();
  await answer(1, value(7, { can_issue: !withdraw }));
  expect(button.hasAttribute("aria-disabled")).toBe(false);
  expect(form.isConnected).toBe(!withdraw);
  expect(document.activeElement).toBe(moved ? period("Тиждень") : button);
  await user.tab();
  expect(document.activeElement).toBe(period(moved ? "Місяць" : "Тиждень"));
});

it.each(["Оновити звіт", "Оновити дані звіту"])("resolves a source conflict through %s without losing the revision", async (action) => {
  const user = userEvent.setup();
  const message = "Джерела змінилися. Оновіть попередній перегляд";
  const issue = vi.spyOn(reporting, "issue")
    .mockRejectedValueOnce(Object.assign(new Error(message), { status: 409 }))
    .mockResolvedValue({ number: "TEST-8" });
  const form = await startRevision(user);
  await user.clear(screen.getByLabelText("Отримувач"));
  await user.type(screen.getByLabelText("Отримувач"), "Архів");
  await user.click(submitCopy());
  expect(screen.getByText(message)).toBeTruthy();
  expect(submitCopy().disabled).toBe(true);
  let finish;
  reporting.copies.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await user.click(screen.getByRole("button", { name: action }));
  await answer(1, value(8));
  expect(submitCopy().disabled).toBe(true);
  fireEvent.submit(form);
  expect(issue).toHaveBeenCalledOnce();
  await act(async () => finish([original]));
  expect(screen.queryByText(message)).toBeNull();
  expect(submitCopy().disabled).toBe(false);
  await user.click(submitCopy());
  expect(issue).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({
    previous_id: original.id, version: "v8", recipient: "Архів", number: "TEST-8", reason: "Уточнення",
  }));
  expect(previews).toHaveLength(2);
});

it.each(["before", "after"])("blocks a preview started before the issue conflict even if it finishes %s the 409", async (order) => {
  const user = userEvent.setup();
  const message = "Джерела змінилися під час формування. Оновіть перегляд";
  let refuse;
  const issue = vi.spyOn(reporting, "issue")
    .mockImplementationOnce(() => new Promise((_, reject) => { refuse = reject; }))
    .mockResolvedValue({ number: "TEST-8" });
  const form = await startRevision(user);
  await user.click(submitCopy());
  await user.click(refreshReport());
  if (order === "before") await answer(1, value(7));
  await act(async () => refuse(Object.assign(new Error(message), { status: 409 })));
  if (order === "after") await answer(1, value(7));
  expect(screen.getByText(message)).toBeTruthy();
  expect(submitCopy().disabled).toBe(true);
  fireEvent.submit(form);
  await user.click(refreshReport());
  await reject(2, 503);
  fireEvent.submit(form);
  expect(issue).toHaveBeenCalledOnce();
  expect(screen.getByText(message)).toBeTruthy();
  await user.click(refreshReport());
  await answer(3, value(8));
  expect(screen.queryByText(message)).toBeNull();
  await user.click(submitCopy());
  const [key, payload] = issue.mock.calls[0];
  expect(issue).toHaveBeenLastCalledWith(key, { ...payload, version: "v8" });
});

it("keeps the source conflict on the preview when the registration is reopened", async () => {
  const user = userEvent.setup();
  const message = "Джерела змінилися. Оновіть попередній перегляд";
  vi.spyOn(reporting, "issue").mockRejectedValueOnce(Object.assign(new Error(message), { status: 409 }));
  await startRevision(user);
  await user.click(submitCopy());
  await user.click(screen.getByRole("button", { name: "Скасувати" }));
  await user.click(prepare());
  expect(submitCopy().disabled).toBe(true);
  expect(screen.getByText(message)).toBeTruthy();
  await user.click(refreshReport());
  await answer(1, value(8));
  expect(submitCopy().disabled).toBe(false);
});

it("closes the registration and blocks it until the refused copies list is allowed again", async () => {
  let refuse;
  reporting.copies.mockImplementationOnce(() => new Promise((_, reject) => { refuse = reject; }))
    .mockResolvedValue([copyRow]);
  const user = userEvent.setup();
  openReport();
  await waitFor(() => expect(previews).toHaveLength(1));
  await answer(0, value(7));
  await user.click(prepare());
  await user.type(screen.getByLabelText("Отримувач"), "Навчальний отримувач");
  await act(async () => refuse(Object.assign(new Error("Доступ закрито"), { status: 403 })));
  expect(screen.queryByLabelText("Отримувач")).toBeNull();
  expect(document.activeElement).toBe(document.getElementById("report-copies"));
  expect(prepare().disabled).toBe(true);
  await user.click(screen.getByRole("button", { name: "Повторити" }));
  await screen.findByText(/COPY-7/);
  expect(prepare().disabled).toBe(false);
});

it("discards registration confirmation after a copies refusal", async () => {
  let denyCopies;
  let finishIssue;
  reporting.copies.mockImplementationOnce(() => new Promise((_, reject) => { denyCopies = reject; }))
    .mockRejectedValue(Object.assign(new Error("Доступ закрито"), { status: 403 }));
  const issue = vi.spyOn(reporting, "issue").mockImplementation(() => new Promise((resolve) => { finishIssue = resolve; }));
  const user = userEvent.setup();
  openReport();
  await waitFor(() => expect(previews).toHaveLength(1));
  await answer(0, value(7));
  await user.click(prepare());
  await user.type(screen.getByLabelText("Отримувач"), "Синтетичний отримувач");
  await user.type(screen.getByLabelText("Реєстраційний номер"), "STALE-ISSUE");
  await user.click(screen.getByRole("button", { name: "Видати примірник" }));
  expect(issue).toHaveBeenCalledTimes(1);
  await act(async () => denyCopies(Object.assign(new Error("Доступ закрито"), { status: 403 })));
  expect(screen.queryByLabelText("Отримувач")).toBeNull();
  expect(prepare().disabled).toBe(true);
  await act(async () => finishIssue({ number: "STALE-ISSUE" }));
  expect.soft(screen.queryByText(/STALE-ISSUE/)).toBeNull();
  expect.soft(reporting.copies).toHaveBeenCalledTimes(1);
  expect(prepare().disabled).toBe(true);
});

it("disables an open registration after the refreshed preview removes issuance permission", async () => {
  reporting.options.mockResolvedValue({ head: true, can_issue: true, psychologists: [], units: [] });
  const issue = vi.spyOn(reporting, "issue").mockResolvedValue({ number: "DISABLED-ISSUE" });
  const user = userEvent.setup();
  openReport();
  await waitFor(() => expect(previews).toHaveLength(1));
  await answer(0, value(7));
  await user.click(prepare());
  await user.type(screen.getByLabelText("Отримувач"), "Синтетичний отримувач");
  await user.type(screen.getByLabelText("Реєстраційний номер"), "DISABLED-ISSUE");
  await user.click(refreshReport());
  const form = document.querySelector(".report-issue");
  expect(form.closest("[inert]")).toBeTruthy();
  fireEvent.submit(form);
  expect(issue).not.toHaveBeenCalled();
  await answer(1, value(7, { can_issue: false }));
  expect(prepare().disabled).toBe(true);
  const submit = screen.queryByRole("button", { name: "Видати примірник" });
  expect.soft(submit === null || submit.disabled).toBe(true);
  if (submit) await user.click(submit);
  expect(issue).not.toHaveBeenCalled();
});

it("moves focus from a withdrawn registration to the copies heading", async () => {
  const user = userEvent.setup();
  openReport();
  await waitFor(() => expect(previews).toHaveLength(1));
  await answer(0, value(7));
  await user.click(prepare());
  await user.click(refreshReport());
  screen.getByLabelText("Отримувач").focus();
  await answer(1, value(7, { can_issue: false }));
  expect(document.activeElement).toBe(document.getElementById("report-copies"));
});

it("discards a copy that finishes downloading after its report was replaced", async () => {
  reporting.copies.mockResolvedValue([copyRow]);
  let finish;
  vi.spyOn(reporting, "download")
    .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
    .mockResolvedValue(printFile);
  const save = vi.spyOn(downloads, "downloadBase64").mockImplementation(() => {});
  const user = userEvent.setup();
  openReport();
  await waitFor(() => expect(previews).toHaveLength(1));
  await answer(0, value(7));
  await user.click(await screen.findByRole("button", { name: "PDF" }));
  await user.click(period("Місяць"));
  await user.click(period("Рік"));
  await answer(2, value(7));
  await screen.findByRole("button", { name: "PDF" });
  await act(async () => finish(printFile));
  expect(save).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "PDF" }));
  expect(save).toHaveBeenCalledExactlyOnceWith(printFile.data, printFile.mime, printFile.filename);
});

it("holds the scrolled area under a shorter result and points back to the report", () => {
  let contentBottom = 900;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function () {
    if (this.matches(".result-body")) return { height: 0, top: 0, bottom: 0 };
    return this.matches(".stable-results") ? { height: 3000, top: -2000, bottom: 1000 }
      : this.matches(".content") ? { height: 800, top: 0, bottom: 800 } : { height: 10, top: 0, bottom: contentBottom };
  });
  const { container } = render(<main className="content"><StableResults pastEnd="Звіт закінчується вище.">
    <div className="result-body"><p>Записи</p></div>
  </StableResults></main>);
  const scroller = container.firstChild, region = scroller.firstChild;
  Object.defineProperties(scroller, { scrollHeight: { value: 3100 }, clientHeight: { value: 800 } });
  const scroll = (top) => { scroller.scrollTop = top; fireEvent.scroll(scroller); return region.style.getPropertyValue("--scroll-floor"); };
  expect(scroll(2100)).toBe("2800px");
  expect(screen.queryByText("Звіт закінчується вище.")).toBeNull();
  contentBottom = -1500;
  expect(scroll(1600)).toBe("2300px");
  expect(screen.getByText("Звіт закінчується вище.")).toBeTruthy();
  contentBottom = 500;
  expect(scroll(0)).toBe("0px");
  expect(screen.queryByText("Звіт закінчується вище.")).toBeNull();
});

it("shows only the last preset when responses arrive out of order", async () => {
  const user = userEvent.setup();
  openReport();
  await waitFor(() => expect(previews).toHaveLength(1));
  await answer(0, value(7));
  await user.click(period("Місяць"));
  await user.click(period("Тиждень"));
  await user.click(period("Рік"));
  await user.click(period("Квартал"));
  expect(previews.slice(1).map(({ filters }) => [filters.start, filters.end])).toEqual([
    ["2026-12-01", "2026-12-31"], ["2026-12-21", "2026-12-27"],
    ["2026-01-01", "2026-12-31"], ["2026-10-01", "2026-12-31"],
  ]);
  await answer(1, value(4));
  expect(tile().disabled).toBe(true);
  expect(screen.queryByText(/^Прийом 4-/)).toBeNull();
  await answer(4, value(5));
  await answer(3, value(9));
  await answer(2, value(2));
  expect(tile().textContent).toContain("5");
  expect(period("Квартал").getAttribute("aria-pressed")).toBe("true");
});

it("keeps the neutral summary and restores keyboard focus when retrying a changed-filter 503", async () => {
  const user = userEvent.setup();
  openReport();
  await waitFor(() => expect(previews).toHaveLength(1));
  await answer(0, value(7));
  const summary = overview();
  await user.click(period("Місяць"));
  const announcement = screen.getByRole("status");
  expect(announcement.textContent).toBe("Формування звіту…");
  expect(announcement.closest('[aria-busy="true"]')).toBeNull();
  await reject(1, 503);
  expect(screen.getByRole("alert").textContent).toContain("Звіт недоступний");
  expect(overview()).toBe(summary);
  expect(screen.queryByRole("button", { name: "Підготувати примірник" })).toBeNull();
  screen.getByRole("button", { name: "Спробувати ще раз" }).focus();
  await user.keyboard("{Enter}");
  expect(document.activeElement).toBe(refreshReport());
  expect(overview()).toBe(summary);
  expect(previews[2].filters).toEqual(previews[1].filters);
  await answer(2, value(3));
  expect(tile().textContent).toContain("3");
  expect(document.activeElement).toBe(refreshReport());
  expect(screen.queryByRole("alert")).toBeNull();
});

it("does not load or expose copies while a changed scope awaits approval", async () => {
  reporting.copies.mockResolvedValue([copyRow]);
  const user = userEvent.setup();
  openReport();
  await waitFor(() => expect(previews).toHaveLength(1));
  await answer(0, value(7, { title: "Захищений підсумок" }));
  await screen.findByRole("button", { name: "PDF" });
  reporting.copies.mockClear();
  await user.selectOptions(screen.getByLabelText("Область"), "psychologist");
  expect(previews[1].filters.scope).toBe("psychologist");
  expect(overview().textContent).not.toContain("Захищений підсумок");
  expect(screen.queryByText(/COPY-7|Навчальний отримувач/)).toBeNull();
  expect(screen.queryByText(/^Прийом 7-/)).toBeNull();
  expect(screen.queryByRole("button", { name: "PDF" })).toBeNull();
  expect(reporting.copies).not.toHaveBeenCalled();
  await reject(1, 403);
  expect(screen.queryByText(/COPY-7|Навчальний отримувач/)).toBeNull();
  expect(screen.queryByRole("button", { name: "PDF" })).toBeNull();
  expect(reporting.copies).not.toHaveBeenCalled();
});

it("keeps the guidance action for an invalid period or a missing unit", async () => {
  const user = userEvent.setup();
  openReport();
  await waitFor(() => expect(previews).toHaveLength(1));
  await answer(0, value(7));
  const focusAction = screen.getByRole("button", { name: "Показати на екрані" });
  const from = screen.getByLabelText("Від");
  await user.clear(from);
  expect(screen.getByRole("button", { name: "Показати на екрані" })).toBe(focusAction);
  expect(HTMLElement.prototype.scrollIntoView).not.toHaveBeenCalled();
  await user.click(focusAction);
  expect(document.activeElement).toBe(from);
  await user.click(period("Рік"));
  await user.selectOptions(screen.getByLabelText("Область"), "unit");
  expect(screen.getByRole("button", { name: "Показати на екрані" })).toBe(focusAction);
  await user.click(focusAction);
  expect(document.activeElement).toBe(screen.getByLabelText("Підрозділ на дату запису"));
});

it.each([401, 403, 404])("evicts the exact preview after %i and keeps its rows out of a pending retry", async (status) => {
  const user = userEvent.setup();
  openReport();
  await waitFor(() => expect(previews).toHaveLength(1));
  await answer(0, value(7));
  await user.click(refreshReport());
  await reject(1, status);
  expect(screen.queryByText(/^Прийом 7-/)).toBeNull();
  reporting.copies.mockClear();
  await user.click(refreshReport());
  expect(previews[2].filters).toEqual(previews[0].filters);
  expect(screen.queryByText(/^Прийом 7-/)).toBeNull();
  expect(reporting.copies).not.toHaveBeenCalled();
  await answer(2, value(2));
  expect(screen.getAllByText(/^Прийом 2-/)).toHaveLength(2);
});

it("clears the summary and rows when a paginated preview denies access", async () => {
  reporting.options.mockResolvedValue({ head: true, can_issue: true, psychologists: [], units: [] });
  reporting.copies.mockResolvedValue([copyRow]);
  const user = userEvent.setup();
  openReport();
  await waitFor(() => expect(previews).toHaveLength(1));
  await answer(0, value(51, { title: "Захищений підсумок" }));
  await screen.findByText(/COPY-7/);
  await user.click(screen.getByRole("button", { name: "Наступні" }));
  await reject(1, 403);
  expect(overview().textContent).not.toContain("Захищений підсумок");
  await user.click(refreshReport());
  expect(screen.queryByText(/^Прийом 51-/)).toBeNull();
  expect(screen.queryByText(/COPY-7/)).toBeNull();
  expect(prepare().disabled).toBe(true);
});

it("locks rows and copy downloads on refresh and rejects a file that arrives during the check", async () => {
  const user = userEvent.setup();
  reporting.copies.mockResolvedValue([copyRow]);
  let finish;
  const download = vi.spyOn(reporting, "download").mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  const save = vi.spyOn(downloads, "downloadBase64").mockImplementation(() => {});
  const router = openReport();
  await waitFor(() => expect(previews).toHaveLength(1));
  await answer(0, value(1));
  const row = screen.getByRole("link", { name: /Відкрити запис/ });
  const pdf = screen.getByRole("button", { name: "PDF" });
  const guide = screen.getByRole("button", { name: "Показати на екрані" });
  await user.click(pdf);
  await user.click(refreshReport());
  expect(screen.getByRole("button", { name: "Показати на екрані" })).toBe(guide);
  expect(row.closest("[inert][aria-hidden=true]")).toBeTruthy();
  expect(pdf.closest("[inert]")).toBeTruthy();
  fireEvent.click(row);
  expect(router.state.location.pathname).toBe("/reports");
  await act(async () => finish(printFile));
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(pdf);
  expect(download).toHaveBeenCalledTimes(1);
  await reject(1, 403);
  expect(row.isConnected).toBe(false);
  expect(pdf.isConnected).toBe(false);
});

it("invalidates pending personal prints on a same-version refresh and unlocks the new report", async () => {
  const { print, save, finish } = deferPersonalPrint();
  const user = userEvent.setup();
  openPersonalReport();
  await waitFor(() => expect(previews).toHaveLength(1));
  await answer(0, value(1));
  await user.click(printPdf());
  await user.click(refreshReport());
  const blocked = document.querySelector('[aria-label="Друк КПС"] button');
  expect(blocked.disabled).toBe(true);
  expect(blocked.closest("[inert]")).toBeTruthy();
  fireEvent.click(blocked);
  expect(print).toHaveBeenCalledTimes(1);
  await finish();
  expect(save).not.toHaveBeenCalled();
  await answer(1, value(1));
  await user.click(printPdf());
  expect(save).toHaveBeenCalledTimes(1);
});

it("retains the last valid rows when the same filters fail with a 503", async () => {
  const user = userEvent.setup();
  openReport();
  await waitFor(() => expect(previews).toHaveLength(1));
  await answer(0, value(7));
  await user.click(refreshReport());
  await reject(1, 503);
  expect(screen.getByRole("alert").textContent).toContain("Показано попередні дані");
  expect(screen.queryByRole("link", { name: /Відкрити запис/ })).toBeNull();
  expect(screen.getAllByText(/^Прийом 7-/)).toHaveLength(7);
  await user.click(refreshReport());
  expect(screen.getAllByText(/^Прийом 7-/)).toHaveLength(7);
  await answer(2, value(2));
  expect(screen.getAllByText(/^Прийом 2-/)).toHaveLength(2);
});

it("closes an open registration when the period changes and issues the visible report", async () => {
  const issue = vi.spyOn(reporting, "issue").mockResolvedValue({ number: "12" });
  const user = userEvent.setup();
  openReport();
  await waitFor(() => expect(previews).toHaveLength(1));
  await answer(0, value(7));
  await user.click(screen.getByRole("button", { name: "Підготувати примірник" }));
  await user.type(screen.getByLabelText("Отримувач"), "Навчальний отримувач");
  await user.click(period("Тиждень"));
  expect(screen.queryByRole("button", { name: "Видати примірник" })).toBeNull();
  await answer(1, value(2));
  expect(screen.queryByRole("button", { name: "Видати примірник" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Підготувати примірник" }));
  await user.type(screen.getByLabelText("Отримувач"), "Навчальний отримувач");
  await user.type(screen.getByLabelText("Реєстраційний номер"), "12");
  await user.click(screen.getByRole("button", { name: "Видати примірник" }));
  expect(issue).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({
    version: "v2", filters: expect.objectContaining({ start: "2026-12-21", end: "2026-12-27" }),
  }));
});

it("hides personal data during an unapproved direction change and discards a print across A → B → A", async () => {
  const { print, save, finish } = deferPersonalPrint();
  const user = userEvent.setup();
  const router = openPersonalReport();
  await waitFor(() => expect(previews).toHaveLength(1));
  await answer(0, value(7, { title: "Захищене ім’я", family_relation: "Родинні дані" }));
  await user.click(printPdf());
  await act(() => router.navigate("?direction=ppv"));
  expect(overview().textContent).not.toMatch(/Захищене ім’я|Родинні дані/);
  expect(printPdf().disabled).toBe(true);
  await act(() => router.navigate("?"));
  expect(printPdf().disabled).toBe(true);
  await answer(2, value(7));
  await finish();
  expect(save).not.toHaveBeenCalled();
  await user.click(printPdf());
  expect(print).toHaveBeenLastCalledWith("pdf", expect.objectContaining({ direction: null }), "v7");
  expect(save).toHaveBeenCalledExactlyOnceWith(printFile.data, printFile.mime, printFile.filename);
});

it.each(["version change", "denial", "unmount"])("discards a personal print on %s", async (change) => {
  const { save, finish } = deferPersonalPrint();
  const user = userEvent.setup();
  const router = openPersonalReport();
  await waitFor(() => expect(previews).toHaveLength(1));
  await answer(0, value(7));
  await user.click(printPdf());
  if (change === "unmount") await act(() => router.navigate("/elsewhere"));
  else {
    await user.click(refreshReport());
    if (change === "denial") await reject(1, 403);
    else await answer(1, value(7, { version: "v8" }));
  }
  await finish();
  expect(save).not.toHaveBeenCalled();
});

it("keeps the registration guidance while the case journal is filtered", async () => {
  let finish;
  vi.spyOn(selection, "pending").mockResolvedValue([]);
  vi.spyOn(selection, "list")
    .mockResolvedValueOnce({ items: [], owners: [], can_create: true })
    .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
    .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const user = userEvent.setup();
  const router = open(<CaseJournal />, "/selection?respondent=a", "/selection", "selection");
  await screen.findByRole("button", { name: "Зареєструвати справу" });
  await waitFor(() => expect(hint()).toContain("Натисніть «Зареєструвати справу»"));
  const before = hint();
  await user.selectOptions(screen.getByLabelText("Стан"), "open");
  expect(screen.getByRole("button", { name: "Показати на екрані" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Зареєструвати справу" }));
  expect(screen.queryByText("Реєстрація направлення")).toBeNull();
  expect(hint()).toBe(before);
  await act(() => router.navigate("?respondent=b&state=open"));
  expect(screen.queryByRole("button", { name: "Зареєструвати справу" })).toBeNull();
  expect(hint()).toContain("Якщо реєстрація недоступна");
  await act(async () => finish({ items: [], owners: [], can_create: false }));
  expect(hint()).toContain("Якщо реєстрація недоступна");
});

it("locks the person report across A → B → A and revokes its open detail even if B finishes late", async () => {
  const person = { id: "p", last_name: "Демо" };
  vi.spyOn(users, "get").mockResolvedValue(person);
  vi.spyOn(reporting, "personOptions").mockResolvedValue({ can_view_summary: true });
  const data = { total: 1, items: [{ id: "r", respondent: person, methodic: { id: "m", name: "Демо-тест" }, scale_results: {} }] };
  let late, deny;
  vi.spyOn(testing, "listResults").mockResolvedValueOnce(data)
    .mockImplementationOnce(() => new Promise((resolve) => { late = resolve; }))
    .mockImplementationOnce(() => new Promise((_, reject) => { deny = reject; }));
  const openResult = vi.fn(), revoke = vi.fn();
  const user = userEvent.setup();
  open(<RespondentReport onOpenResult={openResult} onAccessDenied={revoke} />, "/respondents/p/report", "/respondents/:id/report", "reports");
  const button = await screen.findByRole("button", { name: "Відкрити результат" });
  const filter = screen.getByLabelText("Напрям роботи");
  await user.click(button);
  await user.selectOptions(filter, "ppv");
  await user.selectOptions(filter, "");
  expect(button.closest("[inert][aria-hidden=true]")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Підготувати до друку" }).disabled).toBe(true);
  fireEvent.click(button);
  expect(openResult).toHaveBeenCalledTimes(1);
  await act(async () => deny(Object.assign(new Error("Відмовлено"), { status: 403 })));
  await act(async () => late(data));
  expect(revoke).toHaveBeenCalledOnce();
  expect(screen.queryByText("Демо-тест")).toBeNull();
  expect(screen.getByRole("alert").textContent).toContain("Відмовлено");
});

it("does not report missing test results before the filtered page has loaded", async () => {
  const person = { id: "p", last_name: "Демо", first_name: "Людина" };
  vi.spyOn(users, "get").mockResolvedValue(person);
  vi.spyOn(questionnaires, "detail");
  vi.spyOn(reporting, "personOptions").mockResolvedValue({ can_view_summary: true });
  let finish;
  vi.spyOn(testing, "listResults")
    .mockResolvedValueOnce({ total: 1, items: [{ id: "r", respondent: person, methodic: { id: "m", name: "Методика" }, test_date: "2026-12-01", activity_type: "aid", scale_results: {} }] })
    .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const user = userEvent.setup();
  open(<RespondentReport />, "/respondents/p/report", "/respondents/:id/report", "reports");
  await screen.findByText("Методика");
  const before = hint();
  await user.selectOptions(screen.getByLabelText("Напрям роботи"), "ppv");
  expect(screen.getByText("Методика").closest("[inert][aria-hidden=true]")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Відкрити результат" })).toBeNull();
  expect(hint()).toBe(before);
  await act(async () => finish({ total: 0, items: [] }));
  await waitFor(() => expect(hint()).toContain("немає проходжень для друку"));
  // The print stylesheet leaves this direct child visible when no report is selected.
  expect(document.querySelector(".respondent-report > .report-print-instruction")).toBeTruthy();
});
