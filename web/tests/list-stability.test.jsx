import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MantineProvider } from "@mantine/core";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { adaptation, careCertificates, questionnaires, reporting, selection, tasks, testing, training, users, workflow, workspace } from "../src/api/index.js";
import { ClinicalWorkflowContext } from "../src/lib/clinical-workflow.jsx";
import { GuidanceHost, GuidanceProvider, GuideSlot } from "../src/help/Guidance.jsx";
import { GuideContext } from "../src/help/guide-context.js";
import FilterLoading from "../src/components/FilterLoading.jsx";
import StableResults from "../src/components/StableResults.jsx";
import { ProcessWorkspaceContext } from "../src/lib/use-process-workspace.js";
import { AttemptList } from "../src/pages/Questionnaires.jsx";
import { CaseJournal } from "../src/pages/SelectionCases.jsx";
import ProcessDay, { CaseloadPage } from "../src/pages/ProcessDay.jsx";
import PsychologistsPage from "../src/pages/Psychologists.jsx";
import RespondentReport from "../src/pages/RespondentReport.jsx";
import TasksPage from "../src/pages/Tasks.jsx";
import TrainingPage from "../src/pages/Training.jsx";

const failure = (status, message = "Збій " + (status || "мережі")) => Object.assign(new Error(message), { status });
function deferred(spy) {
  const calls = [];
  spy.mockImplementation((...args) => new Promise((resolve, reject) => {
    calls.push({ args, resolve: (v) => act(async () => resolve(v)), reject: (e) => act(async () => reject(e)) });
  }));
  return calls;
}
function open(element, entry, path) {
  const router = createMemoryRouter([
    { path, element: <ClinicalWorkflowContext.Provider value={{ enabled: true, available: true }}>{element}</ClinicalWorkflowContext.Provider> },
    { path: "*", element: <p>Інший екран</p> },
  ], { initialEntries: [entry] });
  render(<MantineProvider env="test"><main className="content" tabIndex={-1}><RouterProvider router={router} /></main></MantineProvider>);
  return router;
}
const button = (name) => screen.getByRole("button", { name });

let scrolled;
beforeEach(() => {
  scrolled = vi.fn();
  HTMLElement.prototype.scrollIntoView = function (options) { scrolled(this.getAttribute("aria-label"), options.block); };
  vi.stubGlobal("localStorage", { getItem: () => "list", setItem() {}, removeItem() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); delete HTMLElement.prototype.scrollIntoView; });

function List({ pending, page = 1, onNext }) {
  return <>
    <input aria-label="Пошук" />
    <StableResults label="Записи" pending={pending}>
      {pending ? <p>Завантаження…</p> : <>
        <p>Сторінка {page}</p>
        <button data-results-nav onClick={onNext}>Далі</button>
        <button onClick={onNext}>Оновити рядок</button>
      </>}
    </StableResults>
  </>;
}

it("reserves the height before the old rows leave the page", async () => {
  const { rerender } = render(<List />);
  const region = screen.getByRole("group", { name: "Записи" });
  const order = [];
  const observer = new MutationObserver((records) => records.forEach((r) => {
    if (r.type === "attributes" && region.getAttribute("aria-busy")) order.push("busy");
    if (r.removedNodes.length) order.push("removed");
  }));
  observer.observe(region, { attributes: true, attributeFilter: ["aria-busy"], childList: true });
  rerender(<List pending />);
  await act(async () => {});
  observer.disconnect();
  expect(order[0]).toBe("busy");
  expect(order).toContain("removed");
  rerender(<List page={2} />);
  expect(region.hasAttribute("aria-busy")).toBe(false);
});

it.each([
  ["mouse", async (user) => user.click(button("Далі")), true],
  ["Enter", async (user) => { button("Далі").focus(); await user.keyboard("{Enter}"); }, true],
  ["another control", async (user) => { await user.click(button("Далі")); screen.getByLabelText("Пошук").focus(); }, false],
  ["Back", async (user) => { await user.click(button("Далі")); window.dispatchEvent(new PopStateEvent("popstate")); }, false],
  ["a row action", async (user) => user.click(button("Оновити рядок")), false],
])("leads to the start of a new page only on request: %s", async (_, turn, moves) => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function () {
    return { height: 900, top: this.matches(".stable-results") ? -500 : 0, bottom: 400 };
  });
  const user = userEvent.setup();
  let finish;
  const view = (props) => <main style={{ overflowY: "auto" }} tabIndex={-1}><List {...props} /></main>;
  const { rerender } = render(view({ onNext: () => { finish = () => rerender(view({ page: 2 })); } }));
  await turn(user);
  rerender(view({ pending: true }));
  const region = screen.getByRole("group", { name: "Записи" });
  expect(document.activeElement).not.toBe(region);
  expect(scrolled).not.toHaveBeenCalled();
  act(() => finish());
  expect(document.activeElement === region).toBe(moves);
  expect(scrolled.mock.calls).toEqual(moves ? [["Записи", "start"]] : []);
  // The request is spent: a later refresh leaves the reader alone.
  act(() => document.activeElement.blur());
  rerender(view({ pending: true }));
  rerender(view({ page: 2 }));
  expect(document.activeElement).not.toBe(region);
});

it("leads to the heading of the list whose page was turned", async () => {
  const user = userEvent.setup();
  const view = (pending) => <StableResults label="Зустрічі" pending={pending}>
    {!pending && <><h4 id="second" tabIndex={-1}>Друга група</h4><button data-results-nav="second">Далі</button></>}
  </StableResults>;
  const { rerender } = render(view(false));
  await user.click(button("Далі"));
  rerender(view(true));
  rerender(view(false));
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Друга група" }));
});

it("returns to the list after a failed page and its retry", async () => {
  const calls = deferred(vi.spyOn(questionnaires, "list"));
  const user = userEvent.setup();
  open(<AttemptList />, "/questionnaires", "/questionnaires");
  const page = (name) => ({ total: 12, items: [{ id: name, respondent_name: name, title: "Тест", status: "scored", created_at: "2026-12-01T10:00:00Z", answered: 1, total: 1 }] });
  await waitFor(() => expect(calls).toHaveLength(1));
  await calls[0].resolve(page("Перша"));
  await user.click(button("Наступна →"));
  await waitFor(() => expect(calls).toHaveLength(2));
  await calls[1].reject(failure(503));
  const region = screen.getByRole("group", { name: "Список тестувань" });
  expect(screen.getByRole("alert").textContent).toContain("Збій 503");
  expect(document.activeElement).toBe(region);
  await user.click(button("Повторити"));
  await waitFor(() => expect(calls).toHaveLength(3));
  expect(calls[2].args[0].page).toBe(2);
  await calls[2].resolve(page("Друга"));
  expect(screen.queryByText("Перша")).toBeNull();
  expect(screen.getByText("Друга")).toBeTruthy();
  expect(document.activeElement).toBe(region);
});

it("starts a new wait when the training journal is retried", async () => {
  const calls = deferred(vi.spyOn(training, "sessions"));
  vi.spyOn(training, "units").mockResolvedValue([]);
  const user = userEvent.setup();
  open(<TrainingPage onOpenEvent={() => {}} />, "/planning/ppsp", "/planning/ppsp");
  await waitFor(() => expect(calls).toHaveLength(1));
  await calls[0].reject(failure(503));
  await user.click(button("Повторити"));
  const region = screen.getByRole("group", { name: "Записи ППсП" });
  expect(region.getAttribute("aria-busy")).toBe("true");
  expect(screen.queryByText(/Збій 503/)).toBeNull();
  await waitFor(() => expect(calls).toHaveLength(2));
  await calls[1].resolve({ items: [], total: 0 });
  expect(document.activeElement).toBe(region);
});

it("delays only the visible indicator and replaces the empty placeholder on a slow request", () => {
  vi.useFakeTimers();
  try {
    const { unmount } = render(<FilterLoading empty={<p>Немає записів</p>}>Оновлюємо…</FilterLoading>);
    const status = screen.getByRole("status");
    act(() => vi.advanceTimersByTime(179));
    expect(status.classList.contains("sr-only")).toBe(true);
    expect(screen.getByText("Немає записів").closest("[inert][aria-hidden=true]")).toBeTruthy();
    act(() => vi.advanceTimersByTime(1));
    expect(status.classList.contains("sr-only")).toBe(false);
    expect(screen.queryByText("Немає записів")).toBeNull();
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("keeps empty day queues quiet, cancels displaced switches and never replays old records", async () => {
  const calls = deferred(vi.spyOn(workspace, "day"));
  vi.spyOn(workspace, "caseload").mockResolvedValue({ scope: "mine", total: 0 });
  vi.spyOn(users, "birthdays").mockResolvedValue([]);
  vi.spyOn(adaptation, "pending").mockResolvedValue([]);
  vi.spyOn(careCertificates, "pending").mockResolvedValue([]);
  const queue = vi.spyOn(workflow, "queue").mockResolvedValue({ items: [], counts: {}, total: 0 });
  const user = userEvent.setup();
  const router = open(<ProcessDay currentUser={{ role: "admin" }} />, "/?view=week", "/");
  await waitFor(() => expect(calls).toHaveLength(1));
  const empty = { items: [], total: 0, can_register_basis: true };
  await calls[0].resolve(empty);
  const region = screen.getByRole("group", { name: "Записи черги" });
  const location = router.state.location;
  await user.click(button("Тиждень"));
  expect(router.state.location).toBe(location);
  await user.click(button("Поручення"));
  expect(within(region).getByText("У цій черзі записів немає.").closest("[inert]")).toBeTruthy();
  expect(region.getAttribute("aria-busy")).toBe("true");
  await user.click(button("Підставу не внесено"));
  expect(calls[1].args[1].aborted).toBe(true);
  const item = { kind: "task", id: "one", label: "Робочий запис", state: "assigned" };
  await calls[2].resolve({ ...empty, total: 1, items: [item] });
  await calls[1].resolve(empty);
  expect(screen.getByText(item.label)).toBeTruthy();
  await user.click(button("День"));
  expect(screen.queryByText(item.label)).toBeNull();
  expect(region.querySelector("[inert]")).toBeNull();
  await calls[3].reject(failure(403));
  expect(within(region).getByRole("alert").textContent).toContain("Збій 403");
  expect(screen.queryByRole("button", { name: "Підставу не внесено" })).toBeNull();
  expect(queue).toHaveBeenCalledTimes(1);
});

it("keeps the task counters in place while the list reloads", async () => {
  const calls = deferred(vi.spyOn(tasks, "worklist"));
  const user = userEvent.setup();
  open(<TasksPage currentUser={{ id: "u", role: "psychologist" }} onOpenTask={() => {}} onNewTask={() => {}} />, "/tasks", "/tasks");
  expect(document.querySelector(".page-counter").textContent).toBe("Задач · —");
  await waitFor(() => expect(calls).toHaveLength(1));
  await calls[0].resolve({ items: [], total: 7, page: 1, page_size: 20, groups: { all: 7, active: 3, mine: 2, overdue: 1 }, statuses: {} });
  expect(document.querySelector(".page-counter").textContent).toBe("Задач · 7");
  await user.click(button(/^Мої/));
  expect(document.querySelector(".page-counter").textContent).toBe("Задач · —");
});

it("shows staff rows together with their actions, and without them if the access fails", async () => {
  const staff = { id: "s", last_name: "Працівник", first_name: "Навчальний", username: "staff", is_active: true };
  vi.spyOn(users, "list").mockResolvedValue({ items: [staff], total: 1 });
  const access = deferred(vi.spyOn(users, "staffAccess"));
  const user = userEvent.setup();
  open(<PsychologistsPage />, "/psychologists", "/psychologists");
  await waitFor(() => expect(access).toHaveLength(1));
  expect(screen.queryByText("staff")).toBeNull();
  await access[0].resolve([{ id: "s", can_view_workload: true }]);
  expect(screen.getByText("staff")).toBeTruthy();
  expect(button("Передача планів")).toBeTruthy();
  await user.click(screen.getByLabelText("Показати архівних та неактивних"));
  await waitFor(() => expect(access).toHaveLength(2));
  await access[1].reject(failure(503));
  expect(screen.getByText("staff")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("Дані про доступ недоступні");
  expect(screen.queryByRole("button", { name: "Передача планів" })).toBeNull();
  expect(button("Доступ").disabled).toBe(true);
});

const person = { id: "p", last_name: "Демо", first_name: "Людина" };
async function openPersonReport() {
  const get = deferred(vi.spyOn(users, "get"));
  const results = deferred(vi.spyOn(testing, "listResults"));
  const options = deferred(vi.spyOn(reporting, "personOptions"));
  const user = userEvent.setup();
  const router = open(<RespondentReport />, "/respondents/p/report", "/respondents/:id/report");
  await waitFor(() => expect(options).toHaveLength(1));
  await get[0].resolve(person);
  await options[0].resolve({ can_view_summary: true });
  await results[0].resolve({ total: 0, items: [] });
  const name = () => screen.queryByRole("heading", { name: /Демо/ });
  const summary = () => screen.queryByRole("link", { name: "Зведений звіт респондента" });
  expect(name()).toBeTruthy();
  const change = async (count) => {
    await user.selectOptions(screen.getByLabelText("Напрям роботи"), count % 2 ? "ppv" : "aid");
    await waitFor(() => expect(options).toHaveLength(count + 1));
  };
  return { get, results, options, router, name, summary, change };
}

it.each([[503], [undefined]])("keeps the person of the report after a temporary failure (%s)", async (status) => {
  const { results, name, summary, change, router } = await openPersonReport();
  await change(1);
  await results[1].reject(failure(status));
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(name()).toBeTruthy();
  expect(summary()).toBeTruthy();
  expect(button("Підготувати до друку").disabled).toBe(true);
  await act(() => router.navigate("/respondents/other/report"));
  expect(name()).toBeNull();
  expect(summary()).toBeNull();
});

it.each([401, 403, 404])("clears the person of the report on %s, even after a faster 503", async (status) => {
  const { get, results, options, name, summary, change } = await openPersonReport();
  await change(1);
  await results[1].reject(failure(503));
  expect(name()).toBeTruthy();
  await options[1].reject(failure(status));
  expect(name()).toBeNull();
  expect(summary()).toBeNull();
  expect(screen.getByRole("alert").textContent).toContain("Збій " + status);
  // A later temporary failure does not bring the name back or hide the refusal.
  await get[1].reject(failure(503));
  expect(name()).toBeNull();
  expect(screen.getByRole("alert").textContent).toContain("Збій " + status);
});

it("keeps the registration button through a server failure and drops it on a refusal", async () => {
  vi.spyOn(selection, "pending").mockResolvedValue([]);
  vi.spyOn(users, "get").mockResolvedValue({ id: "a", last_name: "Демо" });
  const calls = deferred(vi.spyOn(selection, "list"));
  const user = userEvent.setup();
  open(<CaseJournal />, "/selection?respondent=a", "/selection");
  const register = () => screen.queryByRole("button", { name: "Зареєструвати справу" });
  await waitFor(() => expect(calls).toHaveLength(1));
  await calls[0].resolve({ items: [], owners: [], can_create: true });
  expect(register().disabled).toBe(false);
  await user.selectOptions(screen.getByLabelText("Стан"), "open");
  await calls[1].reject(failure(503));
  expect(register().disabled).toBe(true);
  await user.click(button("Повторити"));
  await waitFor(() => expect(calls).toHaveLength(3));
  await calls[2].reject(failure(403));
  expect(register()).toBeNull();
  // The next request has not confirmed the right yet.
  await user.selectOptions(screen.getByLabelText("Стан"), "");
  expect(register()).toBeNull();
});

it("keeps the caseload scope through a server failure and drops it on a refusal", async () => {
  const calls = deferred(vi.spyOn(workspace, "caseload"));
  const user = userEvent.setup();
  const workspaceProfile = { id: "u", current: true, navigation: true };
  open(
    <ProcessWorkspaceContext.Provider value={workspaceProfile}><CaseloadPage currentUser={{ id: "u" }} /></ProcessWorkspaceContext.Provider>,
    "/workspace/caseload", "/workspace/caseload",
  );
  await waitFor(() => expect(calls).toHaveLength(1));
  await calls[0].resolve({ items: [], total: 0, scope: "mine" });
  const title = () => screen.getByRole("heading", { level: 1 }).textContent;
  expect(title()).toBe("Закріплені за мною");
  fireEvent.change(screen.getByLabelText("Пошук"), { target: { value: "Демо" } });
  await waitFor(() => expect(calls).toHaveLength(2));
  await calls[1].reject(failure(503));
  expect(title()).toBe("Закріплені за мною");
  await user.click(button("Повторити"));
  await calls[2].reject(failure(403));
  expect(title()).toBe("Поточний супровід");
});

it("holds the place of the hint button only while its known target is disabled", async () => {
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{ width: 5, height: 5 }]);
  const screenWith = (target) => <GuideContext.Provider value={{ show() {} }}>
    <GuidanceProvider ambient environment={{ capabilities: { workspace: true } }} topic="selection" routeKey="/selection">
      <GuidanceHost />
      <section><GuideSlot ambient goals="case" target="case.create" action="Натисніть кнопку." />{target}</section>
    </GuidanceProvider>
  </GuideContext.Provider>;
  const target = (disabled) => <button data-guide="case.create" disabled={disabled}>Ціль</button>;
  const { rerender } = render(screenWith(target(true)));
  const hint = await screen.findByRole("complementary", { name: "Підказка" });
  const show = () => within(hint).getByText("Показати на екрані");
  expect([show().hidden, show().classList.contains("holds-place")]).toEqual([true, false]);
  rerender(screenWith(target(false)));
  expect(show().hidden).toBe(false);
  rerender(screenWith(target(true)));
  expect([show().hidden, show().classList.contains("holds-place")]).toEqual([true, true]);
  rerender(screenWith(null));
  expect([show().hidden, show().classList.contains("holds-place")]).toEqual([true, false]);
});
