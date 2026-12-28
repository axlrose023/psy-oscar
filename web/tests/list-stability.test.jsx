import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MantineProvider } from "@mantine/core";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { adaptation, careCertificates, questionnaires, reporting, selection, tasks, testing, training, trainingExtras, users, workflow, workspace } from "../src/api/index.js";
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
import TestingPage from "../src/pages/Testing.jsx";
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
  expect(document.activeElement === region).toBe(moves);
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

it("does not scroll back to a page after the reader moved on during loading", async () => {
  const view = (pending) => <main className="content" style={{ overflowY: "auto" }}>
    <List pending={pending} />
  </main>;
  const { container, rerender } = render(view(false));
  const scroller = container.firstChild;
  const region = screen.getByRole("group", { name: "Записи" });
  region.getBoundingClientRect = () => ({ top: -500, bottom: 400 });
  await userEvent.click(button("Далі"));
  rerender(view(true));
  scroller.scrollTop = 800;
  fireEvent.scroll(scroller);
  rerender(view(false));
  expect(scrolled).not.toHaveBeenCalled();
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

it("retains the actual empty result throughout a slow refresh and resets it on scope change", () => {
  vi.useFakeTimers();
  try {
    const view = (pending, scope = "a") =>
      <StableResults previewItems={[]} scope={scope} pending={pending}>
        {pending ? <FilterLoading>Завантаження…</FilterLoading> : <p>Немає записів</p>}
      </StableResults>;
    const { rerender, unmount } = render(view(false));
    const empty = screen.getByText("Немає записів");
    rerender(view(true));
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Оновлення");
    expect(status.classList.contains("sr-only")).toBe(true);
    expect(empty.closest("[inert][aria-hidden=true]")).toBeTruthy();
    act(() => vi.advanceTimersByTime(600));
    expect(status.classList.contains("results-progress")).toBe(true);
    expect(screen.getByText("Немає записів")).toBe(empty);
    rerender(view(false));
    expect(screen.getByText("Немає записів")).toBe(empty);
    expect(empty.closest("[inert]")).toBeNull();
    rerender(view(true, "b"));
    expect(empty.isConnected).toBe(false);
    expect(screen.getByRole("status").textContent).toBe("Завантаження…");
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("only opens a requested registration after the same journal read confirms access", async () => {
  vi.spyOn(selection, "pending").mockResolvedValue([]);
  const calls = deferred(vi.spyOn(selection, "list"));
  const user = userEvent.setup();
  const allowed = { items: [], owners: [], can_create: true, can_review_selection: true };
  open(<CaseJournal />, "/selection", "/selection");
  await waitFor(() => expect(calls).toHaveLength(1));
  await calls[0].resolve(allowed);
  const register = button("Зареєструвати справу");
  const state = screen.getByLabelText("Стан");
  const form = () => screen.queryByRole("form", { name: "Реєстрація направлення" });
  await user.selectOptions(state, "paused");
  await user.click(register);
  expect(form()).toBeNull();
  expect(register.getAttribute("aria-busy")).toBe("true");
  await user.selectOptions(state, "closed");
  await calls[1].resolve(allowed);
  await calls[2].resolve(allowed);
  expect(form()).toBeNull();
  await user.selectOptions(state, "open");
  await user.click(register);
  expect(form()).toBeNull();
  await calls[3].resolve(allowed);
  expect(form()).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByText("Реєстрація направлення"));
  await user.click(button("Скасувати"));
  await user.selectOptions(screen.getByLabelText("Стан"), "");
  await user.click(button("Зареєструвати справу"));
  await calls[4].resolve({ ...allowed, can_create: false });
  expect(form()).toBeNull();
  expect(screen.queryByRole("button", { name: "Зареєструвати справу" })).toBeNull();
});

it("keeps day queues stable, cancels displaced switches and clears previous records on refusal", async () => {
  const calls = deferred(vi.spyOn(workspace, "day"));
  vi.spyOn(workspace, "caseload").mockResolvedValue({ scope: "mine", total: 0 });
  vi.spyOn(users, "birthdays").mockResolvedValue([]);
  vi.spyOn(adaptation, "pending").mockResolvedValue([]);
  vi.spyOn(adaptation, "queue").mockResolvedValue({ items: [], more: false, overdue_total: 0 });
  vi.spyOn(careCertificates, "pending").mockResolvedValue([]);
  vi.spyOn(tasks, "worklist").mockResolvedValue({ total: 0 });
  const queue = vi.spyOn(workflow, "queue").mockResolvedValue({ items: [], counts: {}, total: 0 });
  const user = userEvent.setup();
  const router = open(<ProcessDay currentUser={{ role: "admin" }} />, "/?view=week", "/");
  await waitFor(() => expect(calls).toHaveLength(1));
  const empty = { items: [], total: 0, can_register_basis: true };
  await calls[0].resolve(empty);
  const region = screen.getByRole("group", { name: "Записи черги" });
  const location = router.state.location;
  const summary = within(region).getByText("Усього · 0");
  await user.click(button("Тиждень"));
  expect(router.state.location).toBe(location);
  await user.click(button("Поручення"));
  expect(within(region).getByText("Усього · 0")).toBe(summary);
  expect(summary.getAttribute("aria-hidden")).toBe("true");
  expect(within(region).getByText("У цій черзі записів немає.").closest("[inert]")).toBeTruthy();
  expect(region.getAttribute("aria-busy")).toBe("true");
  await user.click(button("Підставу не внесено"));
  expect(calls[1].args[1].aborted).toBe(true);
  const item = { kind: "task", id: "one", label: "Робочий запис", state: "assigned" };
  await calls[2].resolve({ ...empty, total: 1, items: [item] });
  await calls[1].resolve(empty);
  expect(screen.getByText(item.label)).toBeTruthy();
  await user.click(button("День"));
  expect(screen.getByText(item.label).closest("[inert][aria-hidden=true]")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Робочий запис/ })).toBeNull();
  await calls[3].reject(failure(403));
  expect(screen.queryByText(item.label)).toBeNull();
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
  const counter = document.querySelector(".page-counter");
  expect(counter.textContent).toBe("Задач · 7");
  expect(counter.getAttribute("aria-hidden")).toBe("true");
  await waitFor(() => expect(calls).toHaveLength(2));
  await calls[1].reject(failure(403));
  expect(counter.textContent).toBe("Задач · —");
});

it("keeps a repeated task filter inert until its own response, including a reload after saving", async () => {
  const calls = deferred(vi.spyOn(tasks, "worklist"));
  const onOpenTask = vi.fn();
  const user = userEvent.setup();
  open(<TasksPage currentUser={{ id: "u" }} onOpenTask={onOpenTask} />, "/tasks", "/tasks");
  await waitFor(() => expect(calls).toHaveLength(1));
  const data = { items: [{ id: "one", title: "Навчальна задача" }], total: 1, page: 1, page_size: 20, groups: {}, statuses: {} };
  await calls[0].resolve(data);
  await user.click(button(/^Мої/));
  await user.click(button(/^Усі/));
  expect(calls).toHaveLength(3);
  const row = screen.getByText("Навчальна задача");
  expect(row.closest("[inert][aria-hidden=true]")).toBeTruthy();
  fireEvent.click(row);
  expect(onOpenTask).not.toHaveBeenCalled();
  await calls[2].resolve(data);
  expect(row.closest("[inert]")).toBeNull();
  await act(async () => window.__tasksReload());
  expect(row.closest("[inert]")).toBeTruthy();
  await calls[3].reject(failure(403));
  await calls[1].resolve(data);
  expect(screen.queryByText("Навчальна задача")).toBeNull();
  expect(screen.getByRole("alert")).toBeTruthy();
});

it("blocks the interview preview on reload and drops it when the journal changes", async () => {
  const calls = deferred(vi.spyOn(testing, "listInterviews"));
  const certificates = deferred(vi.spyOn(testing, "listCertificates"));
  open(<TestingPage />, "/testing?tab=interviews", "/testing");
  await waitFor(() => expect(calls).toHaveLength(1));
  const data = { items: [{ id: "one", conclusion: "Висновок з бесіди" }] };
  await calls[0].resolve(data);
  await act(async () => window.__testingReload());
  expect(screen.getByText("Висновок з бесіди").closest("[inert]")).toBeTruthy();
  await userEvent.click(button("Довідки ППВ"));
  expect(screen.queryByText("Висновок з бесіди")).toBeNull();
  await calls[1].resolve(data);
  await certificates[0].reject(failure(403));
  expect(screen.queryByText("Висновок з бесіди")).toBeNull();
});

it.each([false, true])("returns to the saved staff row unless the user moved on (%s)", async (moved) => {
  const user = userEvent.setup();
  const staff = { id: "s", username: "staff", last_name: "Працівник", is_active: true };
  const list = deferred(vi.spyOn(users, "list"));
  vi.spyOn(users, "staffAccess").mockResolvedValue([{ id: "s" }]);
  vi.spyOn(users, "get").mockResolvedValue(staff);
  vi.spyOn(users, "update").mockResolvedValue(staff);
  open(<PsychologistsPage />, "/psychologists", "/psychologists");
  await waitFor(() => expect(list).toHaveLength(1));
  await list[0].resolve({ items: [staff], total: 1 });
  const row = button("Працівник");
  await user.click(row);
  await user.click(button("Зберегти"));
  await waitFor(() => expect(list).toHaveLength(2));
  expect(row.closest("[inert]")).toBeTruthy();
  const filter = screen.getByLabelText("Показати архівних та неактивних");
  if (moved) filter.focus();
  await list[1].resolve({ items: [{ ...staff, position: "Оновлена посада" }], total: 1 });
  expect(screen.getByText("Оновлена посада")).toBeTruthy();
  expect(document.activeElement).toBe(moved ? filter : row);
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

it("keeps a single inactive render during a refresh and releases it when the person changes", () => {
  const action = vi.fn();
  const view = (scope, pending) => <StableResults label="Записи" scope={scope} pending={pending} keepRows>
    {pending ? "Завантаження…" : <button onClick={action} onKeyDown={action} onDrop={action}>Попередня картка</button>}
  </StableResults>;
  const { rerender } = render(view("one", false));
  const row = button("Попередня картка");
  rerender(view("one", true));
  expect(screen.getByText("Попередня картка")).toBe(row);
  expect(row.closest("[inert][aria-hidden=true]")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
  fireEvent.click(row);
  fireEvent.keyDown(row, { key: "Enter" });
  fireEvent.drop(row);
  expect(action).not.toHaveBeenCalled();
  rerender(view("two", true));
  expect(screen.queryByText("Попередня картка")).toBeNull();
  expect(screen.getByText("Завантаження…")).toBeTruthy();
  rerender(view("one", true));
  expect(screen.queryByText("Попередня картка")).toBeNull();
});

it.each([401, 403, 404])("clears staff rows and totals when the access read refuses with %s", async (status) => {
  const staff = { id: "s", username: "staff", last_name: "Зразок", is_active: true };
  vi.spyOn(users, "list").mockResolvedValue({ items: [staff], total: 1 });
  const access = deferred(vi.spyOn(users, "staffAccess"));
  const user = userEvent.setup();
  open(<PsychologistsPage />, "/psychologists", "/psychologists");
  await waitFor(() => expect(access).toHaveLength(1));
  await access[0].resolve([{ id: "s", can_view_workload: true }]);
  const label = screen.getByLabelText("Показати архівних та неактивних");
  const row = button("Зразок");
  label.focus();
  await user.keyboard(" ");
  await waitFor(() => expect(access).toHaveLength(2));
  expect(row.closest("[inert]")).toBeTruthy();
  expect(document.activeElement).toBe(label);
  const count = document.querySelector(".list-counter");
  expect(count.textContent).toBe("Психологів: 1");
  expect(count.getAttribute("aria-hidden")).toBe("true");
  expect(screen.queryByRole("button", { name: "Передача планів" })).toBeNull();
  await access[1].reject(failure(status));
  expect(screen.queryByText("staff")).toBeNull();
  expect(count.textContent).toBe("Психологів: —");
  expect(screen.getByRole("alert").textContent).toContain("Збій " + status);
  await user.click(button("Повторити"));
  await waitFor(() => expect(access).toHaveLength(3));
  expect(screen.queryByText("staff")).toBeNull();
  await access[2].resolve([]);
  expect(button("Доступ").disabled).toBe(true);
  expect(document.activeElement.getAttribute("aria-label")).toBe("Список психологів");
});

it("drops the preview on a network error and retries the same staff filter", async () => {
  const calls = deferred(vi.spyOn(users, "list"));
  vi.spyOn(users, "staffAccess").mockResolvedValue([]);
  const user = userEvent.setup();
  open(<PsychologistsPage />, "/psychologists", "/psychologists");
  await waitFor(() => expect(calls).toHaveLength(1));
  await calls[0].resolve({ items: [{ id: "s", username: "staff", last_name: "Зразок" }], total: 1 });
  const box = screen.getByRole("checkbox");
  await user.click(box);
  expect(box.checked).toBe(true);
  expect(screen.getByText("staff").closest("[inert]")).toBeTruthy();
  await waitFor(() => expect(calls).toHaveLength(2));
  await calls[1].reject(new TypeError("Failed to fetch"));
  expect(screen.queryByText("staff")).toBeNull();
  expect(screen.getByRole("alert").textContent).toContain("Перевірте з’єднання");
  await user.click(button("Повторити"));
  await waitFor(() => expect(calls).toHaveLength(3));
  expect(calls[2].args).toEqual(calls[1].args);
  await calls[2].resolve({ items: [], total: 0 });
  expect(screen.getByText("Психологів: 0")).toBeTruthy();
  expect(screen.getByText("Психологів не знайдено")).toBeTruthy();
});

it("ignores a displaced staff access response, even after the latest rows are actionable", async () => {
  const page = (username) => ({ items: [{ id: username, username, last_name: "Тест" }], total: 1 });
  vi.spyOn(users, "list").mockResolvedValueOnce(page("first")).mockResolvedValueOnce(page("late")).mockResolvedValueOnce(page("current"));
  const access = deferred(vi.spyOn(users, "staffAccess"));
  const user = userEvent.setup();
  open(<PsychologistsPage />, "/psychologists", "/psychologists");
  await waitFor(() => expect(access).toHaveLength(1));
  await access[0].resolve([]);
  const checkbox = screen.getByRole("checkbox");
  await user.click(checkbox);
  await waitFor(() => expect(access).toHaveLength(2));
  await user.click(checkbox);
  await waitFor(() => expect(access).toHaveLength(3));
  expect(screen.getByText("first").closest("[inert]")).toBeTruthy();
  await access[2].resolve([]);
  await access[1].resolve([{ id: "late", can_view_workload: true }]);
  expect(screen.getByText("current").closest("[inert]")).toBeNull();
  expect(screen.queryByText("late")).toBeNull();
  expect(screen.queryByRole("button", { name: "Передача планів" })).toBeNull();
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

it("keeps selection filters for invalid dates and restores focus on access loss", async () => {
  vi.spyOn(selection, "pending").mockResolvedValue([]);
  const calls = deferred(vi.spyOn(selection, "list"));
  const user = userEvent.setup();
  const router = open(<CaseJournal />, "/selection?review=mine&since=2026-12-12", "/selection");
  await waitFor(() => expect(calls).toHaveLength(1));
  await calls[0].resolve({ items: [], owners: [{ id: "o", name: "Психолог" }], can_review_selection: true });
  const review = screen.getByLabelText("Повторне ППВ");
  const until = screen.getByLabelText("До");
  await user.type(until, "01.12.2026");
  await user.tab();
  expect(screen.getByRole("alert").textContent).toContain("Дата");
  expect(calls).toHaveLength(1);
  expect(screen.getByLabelText("Повторне ППВ")).toBe(review);
  await user.clear(until);
  await user.tab();
  await waitFor(() => expect(calls).toHaveLength(2));
  await calls[1].reject(failure(422));
  expect(screen.getByLabelText("Відповідальний психолог")).toBeTruthy();
  await user.selectOptions(review, "decision");
  await calls[2].reject(failure(403));
  expect(screen.queryByLabelText("Відповідальний психолог")).toBeNull();
  expect(screen.queryByLabelText("Повторне ППВ")).toBeNull();
  expect(document.activeElement).toBe(screen.getByText("Журнал справ"));
  await user.click(button("Скинути недоступні фільтри"));
  expect(router.state.location.search).toBe("?since=2026-12-12");
});

it("keeps focus through both caseload scope changes", async () => {
  const calls = deferred(vi.spyOn(workspace, "caseload"));
  const user = userEvent.setup();
  open(<ProcessWorkspaceContext.Provider value={{ id: "u", current: true }}>
    <CaseloadPage currentUser={{ id: "u" }} />
  </ProcessWorkspaceContext.Provider>, "/workspace/caseload", "/workspace/caseload");
  await waitFor(() => expect(calls).toHaveLength(1));
  const all = { items: [], scope: "centre", coverage_status: "confirmed_postings" };
  await calls[0].resolve(all);
  const mine = screen.getByLabelText("Закріплені за мною");
  await user.click(mine);
  await calls[1].resolve({ items: [], scope: "mine", coverage_status: "confirmed" });
  await user.keyboard(" ");
  expect(document.activeElement).toBe(mine);
  await calls[2].resolve(all);
  expect(document.activeElement).toBe(mine);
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

it("holds the scrolled training page when annual filters remove the week controls and releases it on return", async () => {
  vi.spyOn(training, "units").mockResolvedValue([]);
  vi.spyOn(training, "sessions").mockResolvedValue({ items: [], total: 0 });
  const plans = deferred(vi.spyOn(training, "plans"));
  const router = open(<TrainingPage />, "/planning/ppsp?ppsp_unit=ABC", "/planning/ppsp");
  await screen.findByText("У цьому періоді занять немає");
  const plan = button("Річний план"), main = screen.getByRole("main");
  const page = plan.closest(".training-page");
  Object.defineProperties(main, { clientHeight: { value: 704 }, scrollHeight: { value: 801 } });
  page.getBoundingClientRect = () => ({ height: 731 });
  plan.parentElement.getBoundingClientRect = () => ({ bottom: 235 });
  main.scrollTop = 97;
  fireEvent.scroll(main);
  expect(page.style.getPropertyValue("--scroll-floor")).toBe("731px");
  plan.focus();
  await userEvent.keyboard("{Enter}");
  await waitFor(() => expect(plans).toHaveLength(1));
  expect(screen.queryByText("Цей тиждень")).toBeNull();
  expect(page.style.getPropertyValue("--scroll-floor")).toBe("731px");
  expect(document.activeElement).toBe(plan);
  await plans[0].resolve([]);
  expect(screen.getByText("Річний план ще не внесено")).toBeTruthy();
  expect(document.activeElement).toBe(plan);
  expect(router.state.location.search).toContain("ppsp_tab=plans");
  const add = button(/Додати тему/);
  add.focus();
  await userEvent.keyboard("{Enter}");
  await userEvent.click(button("Скасувати"));
  await waitFor(() => expect(document.activeElement).toBe(add));
  expect(main.scrollTop).toBe(97);
  main.scrollTop = 0;
  fireEvent.scroll(main);
  expect(page.style.getPropertyValue("--scroll-floor")).toBe("0px");
  await userEvent.click(button("Журнал занять"));
  expect(screen.getByLabelText("Підрозділ").value).toBe("ABC");
});

it("keeps one accessible training action and preserves the topic until discard is confirmed", async () => {
  vi.spyOn(training, "units").mockResolvedValue([]);
  vi.spyOn(training, "plans").mockResolvedValue([]);
  const report = deferred(vi.spyOn(training, "report"));
  const user = userEvent.setup();
  open(<TrainingPage />, "/planning/ppsp?ppsp_tab=plans", "/planning/ppsp");
  await screen.findByText("Річний план ще не внесено");
  const add = button("Додати тему");
  await user.click(add);
  const topic = screen.getByLabelText("Тема заняття");
  await user.type(topic, "Практичне заняття");
  await user.click(button("Скасувати"));
  const dialog = screen.getByRole("dialog", { name: "Закрити тему без збереження?" });
  // WebKit skips implicit button stops in its default keyboard mode.
  expect(within(dialog).getAllByRole("button").map((b) => b.getAttribute("tabindex"))).toEqual(["0", "0", "0"]);
  await user.click(within(dialog).getByRole("button", { name: "Продовжити редагування" }));
  expect(topic.value).toBe("Практичне заняття");
  await user.click(button("Скасувати"));
  await user.click(button("Відкинути зміни"));
  await waitFor(() => expect(document.activeElement).toBe(add));
  const tab = button("Звіт");
  await user.click(tab);
  await waitFor(() => expect(report).toHaveLength(1));
  expect(button("Запланувати заняття")).toBe(add);
  expect(screen.queryByRole("button", { name: "Додати тему" })).toBeNull();
  expect(document.activeElement).toBe(tab);
});

it("returns focus to the journal or materials row when its drawer closes", async () => {
  vi.spyOn(training, "units").mockResolvedValue([]);
  const row = { id: "event", title: "Навчання", date: "2026-12-28", status: "planned" };
  vi.spyOn(training, "sessions").mockResolvedValue({ items: [row], total: 1 });
  vi.spyOn(training, "detail").mockResolvedValue({ ...row, attendance: [], event_status: "planned" });
  vi.spyOn(training, "plans").mockResolvedValue([{ id: "plan", topic: "Тема", can_read_materials: true }]);
  vi.spyOn(trainingExtras, "materials").mockResolvedValue({ items: [] });
  const user = userEvent.setup();
  open(<TrainingPage />, "/planning/ppsp", "/planning/ppsp");
  const record = await screen.findByRole("button", { name: "Внести облік" });
  await user.click(record);
  await screen.findByText("Зберегти облік");
  await user.click(within(document.querySelector(".drawer-head")).getByRole("button", { name: "Закрити" }));
  await waitFor(() => expect(document.activeElement).toBe(record));
  await user.click(button("Річний план"));
  const materials = await screen.findByRole("button", { name: "Матеріали" });
  await user.click(materials);
  await screen.findByText("Матеріалів ще немає.");
  await user.click(button("Закрити"));
  await waitFor(() => expect(document.activeElement).toBe(materials));
});
