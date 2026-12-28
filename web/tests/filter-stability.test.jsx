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
    button(/^Оцінені/).click();
  });
  await waitFor(() => expect(query(router)).toEqual({ view: "week", queue_view: "reviewed" }));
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

it("reserves the tallest result, not the height that a held scroll has added", () => {
  const sizes = { rows: 400, width: 700 };
  layout(sizes);
  const view = (pending, reserve = true) => <StableResults label="Записи" reserve={reserve} pending={pending}><p data-rows>Рядки</p></StableResults>;
  const { rerender } = render(view(false));
  const region = screen.getByRole("group", { name: "Записи" });
  const reserved = () => region.style.getPropertyValue("--reserved-height");
  const show = (next, reserve) => { rerender(view(true, reserve)); Object.assign(sizes, next); rerender(view(false, reserve)); };
  expect(reserved()).toBe("400px");
  show({ rows: 60, stretched: 900 });
  expect(reserved()).toBe("400px");
  show({ rows: 900 }, false);
  expect(reserved()).toBe("400px");
  show({ rows: 80, stretched: 0, width: 300 });
  expect(reserved()).toBe("80px");
});

it.each([["a shorter result", 400, 100, false, true], ["a longer result", 100, 400, false, false], ["reduced motion", 400, 100, true, false]])(
  "closes the gap under a list gradually only when it should: %s", (_, from, to, reduced, moves) => {
    vi.stubGlobal("matchMedia", (query) => ({ matches: reduced && query.includes("reduced-motion") }));
    const cancel = vi.fn(), animate = vi.fn(() => ({ cancel }));
    HTMLElement.prototype.animate = animate;
    try {
      const view = (rows, pending) => {
        layout({ rows, width: 300 });
        return <StableResults reserve keepRows pending={pending}><p data-rows>{pending ? "" : rows}</p></StableResults>;
      };
      const { rerender } = render(view(from, false));
      rerender(view(from, true));
      expect(animate).not.toHaveBeenCalled();
      rerender(view(to, false));
      // The new rows never wait for the movement.
      expect(screen.getByText(String(to))).toBeTruthy();
      if (!moves) return expect(animate).not.toHaveBeenCalled();
      expect(animate).toHaveBeenCalledExactlyOnceWith({ minHeight: [from + "px", to + "px"] }, expect.objectContaining({ duration: 200 }));
      expect(cancel).not.toHaveBeenCalled();
      // The next request takes over at once.
      rerender(view(to, true));
      expect(cancel).toHaveBeenCalledOnce();
    } finally {
      delete HTMLElement.prototype.animate;
    }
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
