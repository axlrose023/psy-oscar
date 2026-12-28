import { useRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MantineProvider } from "@mantine/core";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { adaptation, careCertificates, questionnaires, reporting, tasks, users, workflow, workspace } from "../src/api/index.js";
import { ClinicalWorkflowContext } from "../src/lib/clinical-workflow.jsx";
import { ProcessWorkspaceContext } from "../src/lib/use-process-workspace.js";
import StableResults from "../src/components/StableResults.jsx";
import useWorkspaceScroll from "../src/hooks/useWorkspaceScroll.js";
import { AttemptList } from "../src/pages/Questionnaires.jsx";
import ProcessDay, { CaseloadPage } from "../src/pages/ProcessDay.jsx";
import PsychologistsPage from "../src/pages/Psychologists.jsx";
import RespondentsPage from "../src/pages/Respondents.jsx";
import ReportsPage from "../src/pages/Reports.jsx";
import TasksPage from "../src/pages/Tasks.jsx";

const pause = (ms) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
const button = (name) => screen.getByRole("button", { name });
const currentUser = { id: "u", role: "admin", first_name: "Олена", last_name: "Навчальна" };
const staff = (name) => ({ id: name, username: "login", last_name: name, is_active: true });
const row = (name) => screen.findByRole("button", { name });

function open(element, entries, path, index = entries.length - 1) {
  const router = createMemoryRouter([
    { path, element: <ClinicalWorkflowContext.Provider value={{ enabled: true, available: true }}>
      <ProcessWorkspaceContext.Provider value={{ id: "u", current: true }}>{element}</ProcessWorkspaceContext.Provider>
    </ClinicalWorkflowContext.Provider> },
    { path: "*", element: <p>Інший екран</p> },
  ], { initialEntries: entries, initialIndex: index });
  render(<MantineProvider env="test"><main className="content" tabIndex={-1}><RouterProvider router={router} /></main></MantineProvider>);
  return router;
}
// A native edit, as the browser makes it: the value and the caret change before React hears of it.
function edit(input, value, caret = value.length) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
  input.setSelectionRange(caret, caret);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
const query = (router) => Object.fromEntries(new URLSearchParams(router.state.location.search));

let list;
beforeEach(() => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  HTMLElement.prototype.scrollIntoView = vi.fn();
  list = vi.spyOn(users, "list").mockImplementation(async (params) => ({
    items: [staff("Рядок " + (params.search || "усі"))], total: 60,
  }));
  vi.spyOn(users, "staffAccess").mockResolvedValue([]);
  vi.spyOn(users, "respondentFilters").mockResolvedValue({ departments: [], psychologists: [] });
  vi.spyOn(users, "birthdays").mockResolvedValue([]);
  vi.spyOn(adaptation, "pending").mockResolvedValue([]);
  vi.spyOn(adaptation, "queue").mockResolvedValue({ items: [], more: false, overdue_total: 0 });
  vi.spyOn(careCertificates, "pending").mockResolvedValue([]);
  vi.spyOn(questionnaires, "list").mockResolvedValue({ items: [], total: 0 });
  vi.spyOn(tasks, "worklist").mockResolvedValue({ items: [], total: 0, page: 1, page_size: 50, groups: {}, statuses: {} });
  vi.spyOn(workspace, "caseload").mockResolvedValue({ items: [], total: 0, scope: "centre", coverage_status: "confirmed" });
  vi.spyOn(workflow, "queue").mockResolvedValue({ items: [], counts: {}, total: 0 });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); delete HTMLElement.prototype.scrollIntoView; });

it.each([
  ["Особовий склад", <RespondentsPage key="r" currentUser={currentUser} onOpenDossier={() => {}} />, "/respondents", () => screen.getByLabelText("Пошук"), "q"],
  ["Психологи", <PsychologistsPage key="p" />, "/psychologists", () => screen.getByLabelText("Пошук"), "q"],
  ["Поточний супровід", <CaseloadPage key="c" currentUser={currentUser} />, "/workspace/caseload", () => screen.getByRole("searchbox"), "search"],
  ["Тестування", <AttemptList key="a" />, "/questionnaires", () => screen.getByLabelText("Пошук"), "attempt_q"],
  ["Задачі", <TasksPage key="t" currentUser={currentUser} />, "/tasks", () => screen.getByLabelText("Пошук за назвою"), "q"],
])("keeps the caret and every letter in the middle of the search: %s", async (_, page, path, find, key) => {
  const router = open(page, [`${path}?${key}=абвг`], path);
  await waitFor(() => expect(find()).toBeTruthy());
  const input = find();
  expect(input.value).toBe("абвг");
  input.focus();
  for (const [value, caret] of [["абXвг", 3], ["абXYвг", 4], ["абXYZвг", 5]]) {
    act(() => edit(input, value, caret));
    // Right after the key, before the router has answered.
    expect([input.value, input.selectionStart]).toEqual([value, caret]);
  }
  await pause(0);
  expect([input.value, input.selectionStart]).toEqual(["абXYZвг", 5]);
  expect(query(router)[key]).toBe("абXYZвг");
});

it("does not write into the search field while an IME composes a word", async () => {
  open(<PsychologistsPage />, ["/psychologists"], "/psychologists");
  await row("Рядок усі");
  const input = screen.getByLabelText("Пошук");
  // React puts its own value tracker on the element, so watch the writes above it.
  const tracked = Object.getOwnPropertyDescriptor(input, "value");
  const written = vi.fn();
  Object.defineProperty(input, "value", {
    configurable: true,
    get() { return tracked.get.call(this); },
    set(next) { written(next); tracked.set.call(this, next); },
  });
  fireEvent.compositionStart(input);
  for (const value of ["к", "ка", "кав"]) {
    act(() => edit(input, value));
    await pause(0);
    expect(input.value).toBe(value);
  }
  fireEvent.compositionEnd(input, { data: "кав" });
  expect(written).not.toHaveBeenCalled();
});

it.each([["text first", true], ["checkbox first", false]])("keeps both filters changed before the page is drawn again: %s", async (_, textFirst) => {
  const state = { returnTo: "/respondents", other: 1 };
  const router = open(<PsychologistsPage />, [{ pathname: "/psychologists", search: "?keep=yes&page=2", state }], "/psychologists");
  await row("Рядок усі");
  const input = screen.getByLabelText("Пошук"), check = screen.getByRole("checkbox");
  await act(async () => {
    const steps = [() => edit(input, "іван"), () => check.click()];
    for (const step of textFirst ? steps : steps.reverse()) step();
  });
  await waitFor(() => expect(list.mock.lastCall[0]).toMatchObject({ search: "іван", page: 1, is_active: undefined }));
  expect(query(router)).toEqual({ keep: "yes", q: "іван", inactive: "1" });
  expect(router.state.location.state).toEqual(state);
  expect([input.value, check.checked]).toEqual(["іван", true]);
});

it("keeps the changes of two lists on one page", async () => {
  vi.spyOn(workspace, "day").mockResolvedValue({ items: [], total: 0 });
  const router = open(<ProcessDay currentUser={currentUser} />, ["/"], "/");
  await screen.findByText(/На цю дату записів немає/);
  await act(async () => {
    button("Тиждень").click();
    button(/^Тестування/).click();
  });
  await userEvent.click(button(/^Оцінені/));
  await waitFor(() => expect(query(router)).toEqual({ desk: "tests", view: "week", queue_view: "reviewed" }));
  expect(screen.queryByText("Тиждень")).toBeNull();
  await act(() => router.navigate(-1));
  expect(button("Тиждень").getAttribute("aria-pressed")).toBe("true");
  expect(screen.queryByRole("button", { name: /^Оцінені/ })).toBeNull();
});

it("uses whole-queue totals, keeps a legacy link on the tests panel and returns to the opened row", async () => {
  vi.mocked(tasks.worklist).mockResolvedValue({ total: 21, items: [] });
  const day = vi.spyOn(workspace, "day").mockResolvedValue({ items: [], total: 0, overdue_total: 17 });
  vi.mocked(workflow.queue).mockImplementation(async ({ view }) => ({
    items: [{ id: "try1", title: "Приклад", respondent_name: "Олена", status: "scored" }],
    counts: { pending: 12, reviewed: 1, in_progress: 0, assigned: 0 },
    total: view === "pending" ? 12 : 1,
  }));
  const router = open(<ProcessDay currentUser={currentUser} />, ["/?date=2026-12-01&queue_view=reviewed"], "/");
  await row(/Олена.*Приклад/);
  expect(button(/Моя робота.*17/)).toBeTruthy();
  expect(button(/Тестування.*12/).getAttribute("aria-pressed")).toBe("true");
  expect(careCertificates.pending).not.toHaveBeenCalled();
  expect(adaptation.pending).not.toHaveBeenCalled();
  await userEvent.click(button(/^Очікують висновку/));
  await waitFor(() => expect(query(router)).toEqual({ date: "2026-12-01", desk: "tests" }));
  expect(day).toHaveBeenCalledOnce();
  expect(screen.getByRole("link", { name: /Задачі.*21/ }).getAttribute("href")).toBe("/tasks?group=overdue");
  expect(tasks.worklist).toHaveBeenCalledOnce();
  expect(workflow.queue).toHaveBeenCalledTimes(2);
  await userEvent.click(button(/Олена.*Приклад/));
  expect(router.state.location.state.returnTo).toBe("/?date=2026-12-01&desk=tests");
  await act(() => router.navigate(-1));
  await waitFor(() => expect(document.activeElement).toBe(button(/Олена.*Приклад/)));
});

it("keeps both registrar destinations available, including an old return hash and empty queues", async () => {
  vi.spyOn(workspace, "day").mockResolvedValue({ items: [], total: 0, overdue_total: 0 });
  const user = { ...currentUser, role: "psychologist", calendar_registrar: true };
  const router = open(<ProcessDay currentUser={user} />, ["/?desk=work#care-registration"], "/");
  await screen.findByText("Довідок до реєстрації немає.");
  expect(button(/^Довідки Г.IX.*0/).getAttribute("aria-pressed")).toBe("true");
  await userEvent.click(button(/^Довідки адаптації.*0/));
  expect(router.state.location.hash).toBe("");
  expect(query(router)).toEqual({ desk: "register" });
  expect(screen.getByText("Довідок до реєстрації немає.")).toBeTruthy();
  await act(() => router.navigate(-1));
  expect(screen.getByRole("heading", { name: "Довідки Г.IX до реєстрації" })).toBeTruthy();
  expect(careCertificates.pending).toHaveBeenCalledOnce();
  expect(adaptation.pending).toHaveBeenCalledOnce();
});

it("keeps both report sections that are switched off together", async () => {
  vi.spyOn(reporting, "options").mockResolvedValue({ head: true, psychologists: [], units: [] });
  vi.spyOn(reporting, "preview").mockReturnValue(new Promise(() => {}));
  const router = open(<ReportsPage currentUser={currentUser} />, ["/reports"], "/reports");
  await userEvent.click(await screen.findByRole("button", { name: /Розділи звіту/ }));
  const boxes = within(screen.getByRole("group", { name: "Розділи звіту" })).getAllByRole("checkbox");
  await act(async () => { boxes[0].click(); boxes[1].click(); });
  await waitFor(() => expect(boxes.slice(0, 3).map((box) => box.checked)).toEqual([false, false, true]));
  expect(query(router).sections.split(",")).toHaveLength(boxes.length - 2);
});

it("asks once after typing, not for the first page of the old search", async () => {
  open(<PsychologistsPage />, ["/psychologists?q=а&page=2"], "/psychologists");
  const old = await row("Рядок а");
  expect(list).toHaveBeenCalledTimes(1);
  const input = screen.getByLabelText("Пошук");
  await act(async () => edit(input, "аб"));
  // The old rows are locked with the first letter.
  expect(old.closest("[inert][aria-hidden=true]")).toBeTruthy();
  await pause(120);
  await act(async () => edit(input, "абв"));
  await pause(200);
  expect(list).toHaveBeenCalledTimes(1);
  const next = await row("Рядок абв");
  expect(list).toHaveBeenCalledTimes(2);
  expect(list.mock.lastCall[0]).toMatchObject({ search: "абв", page: 1 });
  // A letter that is typed and erased again needs no request at all.
  await act(async () => edit(input, "абвг"));
  expect(next.closest("[inert]")).toBeTruthy();
  await act(async () => edit(input, "абв"));
  expect(next.closest("[inert]")).toBeNull();
  await pause(350);
  expect(list).toHaveBeenCalledTimes(2);
});

it("resets at once in the middle of typing", async () => {
  const router = open(<RespondentsPage currentUser={currentUser} onOpenDossier={() => {}} />, ["/respondents?category=officer&q=а"], "/respondents");
  await waitFor(() => expect(document.querySelector("[data-respondent-dossier]")).toBeTruthy());
  const input = screen.getByLabelText("Пошук");
  expect(input.value).toBe("а");
  await act(async () => edit(input, "ан"));
  const asked = list.mock.calls.length;
  await act(async () => button("Скинути").click());
  await pause(30);
  expect(input.value).toBe("");
  expect(query(router)).toEqual({});
  expect(list).toHaveBeenCalledTimes(asked + 1);
  expect(list.mock.lastCall[0]).toMatchObject({ search: undefined, personnel_category: undefined });
  await pause(350);
  expect(list).toHaveBeenCalledTimes(asked + 1);
});

it("follows Back and Forward without waiting or writing the typed text into another entry", async () => {
  const router = open(<PsychologistsPage />, ["/psychologists?q=перший", "/psychologists?q=другий"], "/psychologists");
  await row("Рядок другий");
  const input = screen.getByLabelText("Пошук");
  await act(async () => edit(input, "другий новий"));
  await act(async () => router.navigate(-1));
  expect(input.value).toBe("перший");
  await pause(30);
  expect(list.mock.lastCall[0].search).toBe("перший");
  await pause(350);
  expect(query(router)).toEqual({ q: "перший" });
  expect(list.mock.calls.map(([params]) => params.search)).toEqual(["другий", "перший"]);
  await act(async () => router.navigate(1));
  expect(input.value).toBe("другий новий");
});

const records = (count, from = 0) => Array.from({ length: count }, (_, i) => ({ kind: "event", id: "e" + (from + i), label: "Запис " + (from + i + 1), state: "planned", start: "09:00" }));

it("starts a long day queue with five rows, keeps the exact total and opens the rest in place", async () => {
  const day = vi.spyOn(workspace, "day").mockImplementation(async ({ view, page }) =>
    view === "week" ? { items: page === 1 ? records(12) : records(12, 12), total: 30 }
      : view === "tasks" ? { items: records(6), total: 6 } : { items: records(2), total: 2 });
  const openEvent = vi.fn();
  const user = userEvent.setup();
  const router = open(<ProcessDay currentUser={currentUser} onOpenEvent={openEvent} />, ["/?view=week"], "/");
  const region = await screen.findByRole("group", { name: "Записи черги" });
  const shown = () => within(region).queryAllByRole("button", { name: /Запис \d/ });
  await waitFor(() => expect(shown()).toHaveLength(5));
  expect(region.textContent).toContain("Показано 5 із 30");
  const toggle = button("Показати ще 7");
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  toggle.focus();
  await user.keyboard("{Enter}");
  await waitFor(() => expect(shown()).toHaveLength(12));
  expect(day).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(shown()[5]);
  expect(region.textContent).toContain("1–12 із 30");
  await user.click(within(region).getByRole("button", { name: "Наступна" }));
  await waitFor(() => expect(region.textContent).toContain("13–24 із 30"));
  await user.click(shown()[11]);
  expect(openEvent).toHaveBeenCalledWith("e23");
  // The way back to the open list is in the address.
  expect(query(router)).toEqual({ view: "week", all: "1", page: "2" });
  await user.click(button("Показати перші 5"));
  await waitFor(() => expect(shown()).toHaveLength(5));
  expect(query(router)).toEqual({ view: "week" });
  // One hidden row would take as much room as the button.
  await user.click(button("Поручення"));
  await waitFor(() => expect(shown()).toHaveLength(6));
  expect(screen.queryByRole("button", { name: /Показати ще/ })).toBeNull();
});

it.each([[7, 2, false], [12, 7, false], [13, 7, true], [30, 7, true]])(
  "names exactly the rows that the button opens, out of %i", async (total, more, paged) => {
    vi.spyOn(workspace, "day").mockResolvedValue({ items: records(Math.min(total, 12)), total });
    open(<ProcessDay currentUser={currentUser} />, ["/"], "/");
    const region = await screen.findByRole("group", { name: "Записи черги" });
    const shown = () => within(region).queryAllByRole("button", { name: /Запис \d/ }).length;
    await waitFor(() => expect(shown()).toBe(5));
    expect(region.textContent).toContain("Показано 5 із " + total);
    expect(screen.queryByRole("button", { name: /Показати всі/ })).toBeNull();
    await userEvent.click(button("Показати ще " + more));
    await waitFor(() => expect(shown()).toBe(5 + more));
    // What is still not on the screen has its own way: the pages.
    expect(!!screen.queryByRole("button", { name: "Наступна" })).toBe(paged);
  });

it("reaches every record of a long day queue and comes back from one to its page", async () => {
  vi.spyOn(workspace, "day").mockImplementation(async ({ page }) => ({
    items: records(Math.min(12, 30 - (page - 1) * 12), (page - 1) * 12).map((row) => ({ ...row, kind: "visit" })), total: 30,
  }));
  const user = userEvent.setup();
  const router = open(<ProcessDay currentUser={currentUser} />, ["/?view=week"], "/");
  const numbers = () => screen.queryAllByRole("button", { name: /Запис \d/ }).map((row) => Number(row.textContent.match(/Запис (\d+)/)[1]));
  const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
  await user.click(await screen.findByRole("button", { name: "Показати ще 7" }));
  await waitFor(() => expect(numbers()).toEqual(range(1, 12)));
  for (const [from, to] of [[13, 24], [25, 30]]) {
    await user.click(button("Наступна"));
    await waitFor(() => expect(numbers()).toEqual(range(from, to)));
    expect(document.activeElement).toBe(screen.getByRole("group", { name: "Записи черги" }));
  }
  expect(button("Наступна").disabled).toBe(true);
  await user.click(screen.getByRole("button", { name: /Запис 30/ }));
  expect(router.state.location.pathname).toBe("/care/visits/e29");
  // The link on the record uses the same address as browser Back.
  expect(router.state.location.state.returnTo).toBe("/?view=week&all=1&page=3");
  await act(() => router.navigate(-1));
  await waitFor(() => expect(numbers()).toEqual(range(25, 30)));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: /Запис 30/ }));
  await user.keyboard("{Enter}");
  const { returnTo, returnState } = router.state.location.state;
  await act(() => router.navigate(returnTo, { state: returnState }));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: /Запис 30/ })));
});

it("opens the whole first page when the reader goes back to it from an older link", async () => {
  vi.spyOn(workspace, "day").mockImplementation(async ({ page }) => ({ items: records(12, (page - 1) * 12), total: 30 }));
  open(<ProcessDay currentUser={currentUser} />, ["/?view=week&page=2"], "/");
  await screen.findByRole("button", { name: /Запис 13/ });
  await userEvent.click(button("Попередня"));
  await screen.findByRole("button", { name: /Запис 12/ });
  expect(screen.getAllByRole("button", { name: /Запис \d/ })).toHaveLength(12);
});

function layout(sizes, view = 600) {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function () {
    const height = this.matches("[data-rows], .day-rows") ? sizes.rows
      : this.matches(".stable-results") ? Math.max(sizes.rows, sizes.stretched || 0) : 0;
    return { top: 0, bottom: height, height, width: sizes.width, left: 0, right: 0 };
  });
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}]);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(view);
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() => 100 + sizes.rows);
}

it.each([false, true])("releases the old height immediately, reduced motion %s", (reduced) => {
  vi.stubGlobal("matchMedia", () => ({ matches: reduced }));
  const sizes = { rows: 400, width: 700 };
  layout(sizes);
  const view = (pending) => <StableResults label="Записи" keepRows pending={pending}><p>{sizes.rows}</p></StableResults>;
  const { rerender } = render(view(false));
  const region = screen.getByRole("group", { name: "Записи" });
  rerender(view(true));
  expect(screen.getByText("400").closest("[inert]")).toBeTruthy();
  sizes.rows = 60;
  rerender(view(false));
  expect(screen.getByText("60")).toBeTruthy();
  expect(region.style.getPropertyValue("--settled-height")).toBe("60px");
  expect(region.style.getPropertyValue("--reserved-height")).toBe("");
});

it.each([["events", 360], ["visits", 200]])("tracks only an unchanged report heading on commit to %s", (key, scroll) => {
  const view = (pending, section) => <main className="content">
    <StableResults pastEnd="Кінець" pending={pending}>
      <h2 data-reading-key={section}>Розділ</h2>
    </StableResults>
  </main>;
  const { container, rerender } = render(view(true, "events"));
  const scroller = container.firstChild, list = scroller.firstChild;
  scroller.getBoundingClientRect = () => ({ top: 0, bottom: 600 });
  list.getBoundingClientRect = () => ({ top: -100, bottom: 950 });
  const heading = screen.getByText("Розділ");
  heading.getBoundingClientRect = () => {
    const top = (list.hasAttribute("aria-busy") ? 290 : 450) - scroller.scrollTop;
    return { top, bottom: top + 40 };
  };
  scroller.scrollTop = 200;
  rerender(view(false, key));
  expect(scroller.scrollTop).toBe(scroll);
});

it("holds the scroll of the day queue when a shorter list arrives", async () => {
  vi.spyOn(workspace, "day").mockResolvedValue({ items: records(5), total: 5 });
  layout({ rows: 700, width: 700 });
  open(<ProcessDay currentUser={currentUser} />, ["/"], "/");
  const region = await screen.findByRole("group", { name: "Записи черги" });
  await screen.findByText("Запис 1");
  const scroller = document.querySelector(".content");
  scroller.scrollTop = 200;
  fireEvent.scroll(scroller);
  // 800 px of page, 600 visible, 200 scrolled: the region may not end above the visible area.
  expect(region.style.getPropertyValue("--scroll-floor")).toBe("700px");
  expect(region.classList.contains("holds-scroll")).toBe(true);
});

it.each([["the drawer", "auto", ".drawer-body"], ["the page around an open record", "visible", ".content"]])(
  "holds the scroll of %s", (_, overflowY, holder) => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ height: 700, top: 0, bottom: 700, width: 700 });
    const { container } = render(<main className="content"><div className="drawer-body" style={{ overflowY }}>
      <StableResults holdScroll><p>Записи</p></StableResults>
    </div></main>);
    const scroller = container.querySelector(holder);
    Object.defineProperties(scroller, { scrollHeight: { value: 800 }, clientHeight: { value: 600 } });
    scroller.scrollTop = 200;
    fireEvent.scroll(scroller);
    expect(container.querySelector(".stable-results").style.getPropertyValue("--scroll-floor")).toBe("700px");
  });

it.each([
  ["growth after scrolling past the list", 120, 560, 430, 870],
  ["shrinkage near the end of the list", 560, 120, 690, 250],
  ["the filter is still visible", 120, 560, 60, 60],
  ["the reader tabbed to the next section", 120, 560, 60, 500, true],
  ["the browser already anchored the page", 120, 560, 430, 870, false, true],
])("keeps the reading position on response: %s", (_, before, after, scroll, expected, tabbed, native) => {
  const view = (pending) => <main className="content">
    <button>Фільтр</button>
    <StableResults holdScroll pending={pending}><p>{pending ? "Очікування" : "Рядки"}</p></StableResults>
    <button>Наступний розділ</button>
  </main>;
  const { container, rerender } = render(view(true));
  const scroller = container.firstChild;
  const list = container.querySelector(".stable-results");
  const next = button("Наступний розділ");
  scroller.getBoundingClientRect = () => ({ top: 50, bottom: 850 });
  list.getBoundingClientRect = () => {
    const waiting = list.hasAttribute("aria-busy");
    if (native && !waiting) scroller.scrollTop = expected;
    const top = 250 - scroller.scrollTop;
    return { top, bottom: top + (waiting ? before : after) };
  };
  next.getBoundingClientRect = () => ({ top: list.getBoundingClientRect().bottom + 40, bottom: list.getBoundingClientRect().bottom + 80 });
  (tabbed ? next : button("Фільтр")).focus();
  scroller.scrollTop = scroll;
  rerender(view(false));
  expect(scroller.scrollTop).toBe(expected);
});

it("keeps a section inside the result in place even when the outer height is held", () => {
  const view = (pending) => <main className="content">
    <StableResults pastEnd="Кінець" pending={pending}>
      <p>{pending ? "Очікування" : "Записи"}</p>
      <section data-results-anchor="">Примірники</section>
    </StableResults>
  </main>;
  const { container, rerender } = render(view(true));
  const scroller = container.firstChild, list = scroller.firstChild;
  scroller.getBoundingClientRect = () => ({ top: 0, bottom: 600 });
  list.getBoundingClientRect = () => ({ top: -2000, bottom: 800 });
  const copies = screen.getByText("Примірники");
  copies.getBoundingClientRect = () => ({ top: (list.hasAttribute("aria-busy") ? 2100 : 900) - scroller.scrollTop });
  scroller.scrollTop = 2000;
  rerender(view(false));
  expect(copies.getBoundingClientRect().top).toBe(100);
});

it("releases the old scroll floor when a deep search leaves no rows", () => {
  const view = (pending) => <main className="content">
    <StableResults holdScroll pending={pending}>{pending ? "Очікування" : "Немає записів"}</StableResults>
  </main>;
  const { container, rerender } = render(view(true));
  const scroller = container.firstChild, list = scroller.firstChild;
  scroller.getBoundingClientRect = () => ({ top: 0, bottom: 600 });
  list.getBoundingClientRect = () => ({ top: -2400, bottom: 600, height: 3000 });
  scroller.scrollTop = 2600;
  list.style.setProperty("--scroll-floor", "3000px");
  rerender(view(false));
  expect(parseFloat(list.style.getPropertyValue("--scroll-floor") || "0")).toBe(0);
});

it("restores the scroll of a page only when its lists have loaded", async () => {
  let height = 3000;
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() => height);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(800);
  HTMLElement.prototype.scrollTo = function (_, top) { this.scrollTop = top; };
  function Page({ path, pending }) {
    const ref = useRef(null);
    useWorkspaceScroll(ref, path, true);
    return <main ref={ref} data-testid="scroller"><StableResults pending={pending}>{pending ? <i>…</i> : <b>Рядки</b>}</StableResults></main>;
  }
  try {
    const { rerender } = render(<Page path="/list" />);
    const scroller = screen.getByTestId("scroller");
    scroller.scrollTop = 900;
    fireEvent.scroll(scroller);
    rerender(<Page path="/record" />);
    rerender(<Page path="/list" pending />);
    expect(scroller.scrollTop).toBe(900);
    // The browser moves the page when rows appear above the anchor.
    scroller.scrollTop = 2100;
    height = 4200;
    rerender(<Page path="/list" />);
    await act(async () => {});
    expect(scroller.scrollTop).toBe(900);
    // From here on the reader is in charge.
    scroller.scrollTop = 1500;
    fireEvent.scroll(scroller);
    rerender(<Page path="/list" pending />);
    await act(async () => {});
    expect(scroller.scrollTop).toBe(1500);
  } finally {
    delete HTMLElement.prototype.scrollTo;
  }
});

it("ignores fractional observer feedback without rounding away the first floor or keeping it after scrolling up", () => {
  const observers = [];
  vi.stubGlobal("ResizeObserver", class {
    constructor(measure) { this.measure = measure; }
    observe(node) { if (node.matches(".content")) observers.push(this.measure); }
    disconnect() {}
  });
  render(<main className="content"><StableResults holdScroll><p>Записи</p></StableResults></main>);
  const scroller = screen.getByRole("main"), box = scroller.querySelector(".stable-results");
  Object.defineProperties(scroller, { clientHeight: { value: 600 }, scrollHeight: { value: 800 } });
  scroller.scrollTop = 200;
  let height = 397.8;
  box.getBoundingClientRect = () => ({ height });
  const writes = vi.spyOn(box.style, "setProperty");
  expect(observers).toHaveLength(1);
  observers[0]();
  for (height of [397, 397.4, 397.6, 397.8, 398.2, 396.794, 397.8]) observers[0]();
  expect(writes).toHaveBeenCalledOnce();
  expect(box.style.getPropertyValue("--scroll-floor")).toBe("397.8px");
  height = 420.5;
  observers[0]();
  expect(box.style.getPropertyValue("--scroll-floor")).toBe("420.5px");
  scroller.scrollTop = 150;
  fireEvent.scroll(scroller);
  expect(box.style.getPropertyValue("--scroll-floor")).toBe("372.5px");
  // WebKit at 200% may shift half a CSS pixel even when scrollTop and
  // the current height are both returned as integers.
  vi.stubGlobal("devicePixelRatio", 2);
  height = 420;
  scroller.scrollTop = 100;
  fireEvent.scroll(scroller);
  expect(box.style.getPropertyValue("--scroll-floor")).toBe("322px");
  scroller.scrollTop = 0;
  fireEvent.scroll(scroller);
  expect(box.style.getPropertyValue("--scroll-floor")).toBe("0px");
});

it.each([403, 404, 503])("marks previous desk totals only during the same read scope and drops them on %i", async (status) => {
  const day = vi.spyOn(workspace, "day").mockResolvedValue({ items: [], total: 0, overdue_total: 17 });
  const tests = vi.mocked(workflow.queue).mockResolvedValue({ items: [], counts: { pending: 0 }, total: 0 });
  open(<ProcessDay currentUser={currentUser} />, ["/"], "/");
  const work = await row(/Моя робота.*17/);
  const testing = button(/Тестування.*0/);
  const fail = Object.assign(new Error("Помилка черги"), { status });
  for (const [api, tab, filter, old, result] of [
    [day, work, "Тиждень", "17", { items: [], total: 0, overdue_total: 8 }],
    [tests, testing, /^Оцінені/, "0", { items: [], total: 0, counts: { pending: 8 } }],
  ]) {
    const first = Promise.withResolvers(), second = Promise.withResolvers();
    api.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await userEvent.click(tab);
    await userEvent.click(button(filter));
    const number = tab.querySelector("b");
    expect(number.getAttribute("aria-busy")).toBe("true");
    expect(number.title).toMatch(/Оновлення/);
    expect(number.textContent.endsWith(old)).toBe(true);
    await act(async () => { first.reject(fail); });
    expect(tab.textContent).toContain("Не завантажено");
    expect(tab.querySelector("b")).toBeNull();
    await userEvent.click(within(document.querySelector(".desk-panel")).getByRole("button", { name: "Повторити" }));
    expect(tab.querySelector("b").textContent).toBe("…");
    await act(async () => { second.resolve(result); });
    expect(tab.querySelector("b").textContent).toBe("8");
  }
});

it("retries only the missing tasks total without taking focus on completion", async () => {
  vi.spyOn(workspace, "day").mockResolvedValue({ items: [], total: 0, overdue_total: 7 });
  const second = Promise.withResolvers();
  vi.mocked(tasks.worklist).mockRejectedValueOnce(new Error("Збій")).mockReturnValueOnce(second.promise);
  open(<ProcessDay currentUser={currentUser} />, ["/"], "/");
  const retry = await row("Повторити завантаження задач");
  const link = screen.getByRole("link", { name: /Задачі.*Не завантажено/ });
  retry.focus();
  await userEvent.keyboard("{Enter}");
  expect(document.activeElement).toBe(link);
  const work = button(/Моя робота.*7/);
  work.focus();
  await act(async () => { second.resolve({ total: 13 }); });
  expect(document.activeElement).toBe(work);
  expect(link.textContent).toContain("13");
  expect(tasks.worklist).toHaveBeenCalledTimes(2);
  expect(workspace.day).toHaveBeenCalledOnce();
});

it("reads only the authorized adaptation aggregate until opened, shares the full queue total and clears it after denial", async () => {
  vi.spyOn(workspace, "day").mockResolvedValue({ items: [], total: 0, overdue_total: 7 });
  const read = vi.mocked(adaptation.queue).mockResolvedValueOnce({ overdue_total: 26 })
    .mockResolvedValueOnce({ items: [], more: false, overdue_total: 27 })
    .mockRejectedValueOnce(Object.assign(new Error("Немає доступу"), { status: 403 }));
  open(<ProcessDay currentUser={currentUser} />, ["/"], "/");
  const stages = await row(/Строки адаптації.*26/);
  expect(read).toHaveBeenCalledWith("all", 0, "only");
  await userEvent.click(stages);
  await row(/Строки адаптації.*27/);
  expect(read).toHaveBeenLastCalledWith("all", 0, "include");
  await userEvent.click(button(/^Моя робота/));
  expect(read).toHaveBeenCalledTimes(2);
  await userEvent.click(stages);
  await row(/Строки адаптації.*Не завантажено/);
  expect(stages.querySelector("b")).toBeNull();
  await userEvent.click(within(document.querySelector(".desk-panel")).getByRole("button", { name: "Повторити" }));
  await row(/Строки адаптації.*0/);
});

it.each([401, 403, 404, 503])("keeps the task number while refreshing after a save, clears it on %i and ignores late replies", async (status) => {
  vi.spyOn(workspace, "day").mockResolvedValue({ items: [], total: 0, overdue_total: 9 });
  const late = Promise.withResolvers(), denied = Promise.withResolvers(), retry = Promise.withResolvers();
  const load = vi.mocked(tasks.worklist).mockResolvedValueOnce({ total: 3, items: [] })
    .mockReturnValueOnce(late.promise).mockReturnValueOnce(denied.promise).mockReturnValueOnce(retry.promise);
  open(<ProcessDay currentUser={currentUser} />, ["/"], "/");
  const link = await screen.findByRole("link", { name: /Задачі.*3/ });
  const refresh = () => act(async () => { window.dispatchEvent(new Event("oscar:day-updated")); });
  link.focus();
  await refresh();
  expect(link.querySelector("b").textContent).toBe("3");
  expect(link.querySelector("b").getAttribute("aria-busy")).toBe("true");
  expect(link.textContent).toContain("Оновлення · попереднє значення");
  expect(document.activeElement).toBe(link);
  await refresh();
  await act(async () => { denied.reject(Object.assign(new Error("Збій"), { status })); });
  expect(link.querySelector("b")).toBeNull();
  expect(link.textContent).toContain("Не завантажено");
  await userEvent.click(button("Повторити завантаження задач"));
  expect(link.querySelector("b").textContent).toBe("…");
  await act(async () => { retry.resolve({ total: 0 }); });
  await act(async () => { late.resolve({ total: 97 }); });
  expect(link.querySelector("b").textContent).toBe("0");
  expect(link.querySelector("b").hasAttribute("aria-busy")).toBe(false);
  expect(load).toHaveBeenCalledTimes(4);
  expect(load).toHaveBeenLastCalledWith({ group: "overdue", view: "list" });
});
