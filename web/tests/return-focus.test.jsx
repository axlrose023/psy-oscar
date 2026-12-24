import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { createMemoryRouter, Link, RouterProvider } from "react-router-dom";
import { adaptation, care, careCertificates, selection, testing, users } from "../src/api/index.js";
import { ClinicalWorkflowContext } from "../src/lib/clinical-workflow.jsx";
import { AdaptationQueue, AdaptationRegister, AdaptationSection } from "../src/components/Adaptation.jsx";
import { CareRegistrationQueue } from "../src/components/CareCertificates.jsx";
import { CareHistory } from "../src/components/CareHistory.jsx";
import DirectoryDataTable from "../src/components/DirectoryDataTable.jsx";
import PersonProcess from "../src/components/PersonProcess.jsx";
import CareVisitPage from "../src/pages/CareVisit.jsx";
import { CaseJournal } from "../src/pages/SelectionCases.jsx";

const failure = (status, message = "Збій " + (status || "мережі")) => Object.assign(new Error(message), { status });
function deferred(spy) {
  const calls = [];
  spy.mockImplementation((...args) => new Promise((resolve, reject) => {
    calls.push({ args, resolve: (v) => act(async () => resolve(v)), reject: (e) => act(async () => reject(e)) });
  }));
  return calls;
}
function open(element, entry, path) {
  const wrap = (child) => <ClinicalWorkflowContext.Provider value={{ enabled: true, available: true }}>
    <main id="main-content" className="content" tabIndex={-1}><input aria-label="Інше поле" />{child}</main>
  </ClinicalWorkflowContext.Provider>;
  const router = createMemoryRouter([
    { path, element: wrap(element) },
    { path: "*", element: wrap(<><p>Інший екран</p><Link to="/selection">До журналу</Link></>) },
  ], { initialEntries: [entry] });
  render(<MantineProvider env="test"><RouterProvider router={router} /></MantineProvider>);
  return router;
}
const button = (name) => screen.getByRole("button", { name });
const elsewhere = () => screen.getByLabelText("Інше поле");
function press(control) { control.focus(); fireEvent.click(control); }

beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = () => {};
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); delete HTMLElement.prototype.scrollIntoView; });

const visit = (id, title = "Прийом " + id) => ({ kind: "visit", id, title, state: "planned", direction: "pss", day: "2026-12-01" });
async function openHistory(entry = "/respondents/p?section=history") {
  vi.spyOn(users, "get").mockResolvedValue({ id: "p", last_name: "Тест", first_name: "Анна", is_active: true });
  const calls = deferred(vi.spyOn(testing, "history"));
  const router = open(<PersonProcess respondentId="p" presentation="page" activeTab="history" onClose={() => {}} />, entry, "/respondents/p");
  await act(async () => {});
  return { calls, router };
}

it("goes on from the first added record when the last portion takes its button away", async () => {
  const { calls } = await openHistory();
  await calls[0].resolve({ items: [visit("1")], next: "a" });
  press(button("Показати ще"));
  await calls[1].resolve({ items: [visit("2")], next: "b" });
  expect(document.activeElement).toBe(button("Показати ще"));
  press(button("Показати ще"));
  await calls[2].resolve({ items: [visit("3"), visit("4")], next: null });
  expect(screen.queryByRole("button", { name: "Показати ще" })).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("link", { name: /Прийом 3/ }));
});

it("leaves the focus alone if the reader has moved on before the last portion", async () => {
  const { calls } = await openHistory();
  await calls[0].resolve({ items: [visit("1")], next: "a" });
  press(button("Показати ще"));
  elsewhere().focus();
  await calls[1].resolve({ items: [visit("2")], next: null });
  expect(document.activeElement).toBe(elsewhere());
});

it("keeps the shown records when the next portion fails, and drops them on a refusal", async () => {
  const { calls } = await openHistory();
  await calls[0].resolve({ items: [visit("1")], next: "a" });
  press(button("Показати ще"));
  await calls[1].reject(failure(503));
  expect(screen.getByRole("alert").textContent).toBe("Збій 503");
  expect(document.activeElement).toBe(button("Показати ще"));
  press(button("Показати ще"));
  expect(screen.queryByRole("alert")).toBeNull();
  await calls[2].reject(failure(403));
  expect(screen.queryByRole("link", { name: /Прийом 1/ })).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("group", { name: "Записи історії" }));
  press(button("Спробувати ще раз"));
  await calls[3].resolve({ items: [visit("1")], next: null });
  expect(screen.getByRole("link", { name: /Прийом 1/ })).toBeTruthy();
});

it("returns by browser Back to the record opened from the card", async () => {
  const { calls, router } = await openHistory();
  await calls[0].resolve({ items: [visit("1"), visit("2")], next: null });
  await act(async () => press(screen.getByRole("link", { name: /Прийом 2/ })));
  expect(screen.getByText("Інший екран")).toBeTruthy();
  await act(() => router.navigate(-1));
  await calls[1].resolve({ items: [visit("1"), visit("2")], next: null });
  expect(document.activeElement).toBe(screen.getByRole("link", { name: /Прийом 2/ }));
});

const cases = { items: ["1", "2"].map((id) => ({ id, number: id, person: "Особа " + id, state: "open", opened: "2026-12-01", referral: { number: id } })), owners: [], can_create: true, more: false };
const row = (id) => document.querySelector(`[data-case-id="${id}"]`);
async function openJournal() {
  vi.spyOn(selection, "pending").mockResolvedValue([]);
  const calls = deferred(vi.spyOn(selection, "list"));
  const router = open(<CaseJournal />, "/selection", "/selection");
  await calls[0].resolve(cases);
  await act(async () => press(row("2")));
  await act(() => router.navigate(-1));
  return { calls, router };
}

it("returns by browser Back to the opened case", async () => {
  const { calls, router } = await openJournal();
  await calls[1].resolve(cases);
  expect(document.activeElement).toBe(row("2"));
  // Another visit to the journal is not a return.
  await act(() => router.navigate("/elsewhere"));
  await act(async () => fireEvent.click(screen.getByRole("link", { name: "До журналу" })));
  await calls[2].resolve(cases);
  expect(document.activeElement).toBe(document.body);
});

it("does not take the focus back if the reader is already in a filter", async () => {
  const { calls } = await openJournal();
  screen.getByLabelText("Стан").focus();
  await calls[1].resolve(cases);
  expect(document.activeElement).toBe(screen.getByLabelText("Стан"));
});

it("keeps the focused button of a row when the table renders again", () => {
  const people = [{ id: "p", last_name: "Тест", first_name: "Анна", is_active: true }];
  const table = () => <DirectoryDataTable data={people} onOpen={() => {}} onEdit={() => {}} onArchive={() => {}} />;
  const { rerender } = render(table());
  const opener = document.querySelector("[data-respondent-dossier]");
  opener.focus();
  rerender(table());
  expect(document.activeElement).toBe(opener);
});

const period = { id: "period", person: "Тест Анна", can_write: true, can_register: false, first_contract: true, stages: [
  { id: "stage", ordinal: 1, status: "current", revision: 1, documents: [], starts: "2026-12-01", ends: "2026-12-31" },
] };
it.each([[503], [403], [undefined]])("retries the adaptation queue after a failure (%s)", async (status) => {
  const calls = deferred(vi.spyOn(adaptation, "queue"));
  open(<AdaptationQueue initiallyOpen />, "/", "/");
  await calls[0].reject(failure(status));
  press(button("Повторити"));
  expect(screen.queryByRole("alert")).toBeNull();
  await calls[1].resolve({ items: [{ period_id: "period", id: "stage", stage: 1, person: "Тест Анна", status: "current" }], more: false });
  expect(button(/Тест Анна/)).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("group", { name: "Етапи адаптації" }));
});

it("retries the notes of a stage and says nothing about loading beside the error", async () => {
  vi.spyOn(adaptation, "list").mockResolvedValue({ items: [period], can_write: true, can_create: false, registrars: [] });
  const calls = deferred(vi.spyOn(adaptation, "notes"));
  open(<AdaptationSection respondentId="p" />, "/", "/");
  await act(async () => {});
  await act(async () => { const d = document.getElementById("stage-stage"); d.open = true; fireEvent(d, new Event("toggle")); });
  await calls[0].reject(failure(503));
  expect(screen.queryByText("Завантаження етапу…")).toBeNull();
  press(button("Повторити"));
  expect(screen.getByText("Завантаження етапу…")).toBeTruthy();
  await calls[1].reject(failure(503));
  expect(screen.getByRole("alert").textContent).toBe("Збій 503");
  expect(document.activeElement).toBe(screen.getByRole("alert").closest("[role=group]"));
});

it("leads to the adaptation heading after its retry", async () => {
  const calls = deferred(vi.spyOn(adaptation, "list"));
  open(<AdaptationSection respondentId="p" />, "/", "/");
  await calls[0].reject(failure(503));
  press(button("Повторити"));
  await calls[1].resolve({ items: [], can_write: true, can_create: false, registrars: [] });
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Адаптація" }));
});

it.each([
  ["Довідки адаптації до реєстрації", <AdaptationRegister key="a" />, () => vi.spyOn(adaptation, "pending")],
  ["Довідки Г.IX до реєстрації", <CareRegistrationQueue key="c" />, () => vi.spyOn(careCertificates, "pending")],
])("retries «%s» and says when nothing is left to register", async (name, element, spy) => {
  const calls = deferred(spy());
  open(element, "/", "/");
  expect(screen.queryByRole("group")).toBeNull();
  await calls[0].reject(failure(503));
  press(button("Повторити"));
  await calls[1].resolve([]);
  expect(screen.getByText("Довідок до реєстрації немає.")).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("group", { name }));
});

const visits = (more) => ({ items: [{ id: "v", date: "2026-12-01", start_time: "09:00", status: "planned" }], can_write: true, more });
it("keeps an appointment being filled in through a server failure and drops it on a refusal", async () => {
  const calls = deferred(vi.spyOn(care, "history"));
  open(<CareHistory respondentId="p" onOpen={() => {}} />, "/", "/");
  await calls[0].resolve(visits(true));
  fireEvent.click(button("Додати прийом"));
  const start = document.querySelector('form input[type="time"], form input[name="start_time"], form input');
  fireEvent.change(start, { target: { value: "10:30" } });
  const typed = start.value;
  press(button("Далі"));
  await calls[1].reject(failure(503));
  expect(start.isConnected && start.value).toBe(typed);
  press(button("Повторити"));
  await calls[2].resolve(visits(false));
  expect(start.isConnected && start.value).toBe(typed);
  expect(document.activeElement).toBe(screen.getByRole("group", { name: "Прийоми" }));
  press(button("Назад"));
  await calls[3].reject(failure(403));
  expect(start.isConnected).toBe(false);
  expect(screen.queryByRole("button", { name: "Додати прийом" })).toBeNull();
  expect(button("Повторити")).toBeTruthy();
});

it("asks for the visit again from its own page", async () => {
  const calls = deferred(vi.spyOn(care, "visit"));
  open(<CareVisitPage currentUser={{ id: "u" }} onOpenEvent={() => {}} />, "/care/visits/v", "/care/visits/:id");
  await calls[0].reject(failure(503));
  press(button("Повторити"));
  expect(screen.getByText("Відкриваємо прийом…")).toBeTruthy();
  await calls[1].reject(failure(404, "Прийом не знайдено"));
  expect(within(screen.getByRole("main")).getByRole("alert").textContent).toBe("Прийом не знайдено");
  expect(document.activeElement).toBe(screen.getByRole("main"));
});
