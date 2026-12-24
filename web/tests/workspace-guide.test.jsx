import { fireEvent, within } from "@testing-library/react";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GuideDashboardInvite, GuideTrigger, WorkspaceGuide } from "../src/help/Guide.jsx";
import { acceptGuidance, availableGoals, goals, guidanceText } from "../src/help/guidance.js";
import { GuideSlot, GuidanceHost } from "../src/help/Guidance.jsx";
import { articles } from "../src/help/articles.js";
import { groupGuideItems, guideDirections, guideTopicFor, searchArticles, visibleArticle } from "../src/help/guide-topics.js";
import { workspaceNavigation } from "../src/lib/workspace-navigation.js";
import useOverlayAccessibility from "../src/hooks/useOverlayAccessibility.js";
import { ProductFeedback } from "../src/components/ProductFeedback.jsx";

let root;
let container;
let observers;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  observers = new Map();
  vi.stubGlobal("ResizeObserver", class {
    constructor(measure) { this.measure = measure; }
    observe(element) { observers.set(element, this.measure); }
    disconnect() {}
  });
  const values = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    get length() { return values.size; },
  });
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{ width: 1, height: 1 }]);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const first = { id: "verified-a", role: "psychologist" };
const second = { id: "verified-b", role: "psychologist" };

function Surface({ user, invite = true }) {
  useOverlayAccessibility();
  const [value, setValue] = useState("");
  const navigate = useNavigate();
  return (
    <WorkspaceGuide key={user.id} user={user}>
      <ProductFeedback accountId={user.id} binding="synthetic">
        <GuideTrigger topbar />
        <button type="button" onClick={() => navigate("/")}>Робочий стіл</button>
        {invite && <GuideDashboardInvite />}
      </ProductFeedback>
      <form>
        <textarea value={value} onChange={(event) => setValue(event.target.value)} />
        <GuideTrigger topic="tasks" capabilities={{ taskWork: true }} />
        <button type="submit">Зберегти</button>
      </form>
    </WorkspaceGuide>
  );
}

function mount(user = first, invite = true) {
  return act(() => root.render(<MemoryRouter initialEntries={["/tasks?status=assigned"]}>
    <Surface user={user} invite={invite} />
  </MemoryRouter>));
}

function click(element) {
  return act(() => element.click());
}

function button(label, scope = container) {
  return [...scope.querySelectorAll("button")].find((item) => item.textContent.trim() === label);
}

test("complete article graph, with all pilot routes mapped to real topics", () => {
  const ids = new Set(articles.map(({ id }) => id));
  expect(ids.size).toBe(articles.length);
  for (const article of articles) {
    expect(article.steps.length).toBeGreaterThan(0);
    expect(article.steps.every(({ action, expected }) => action && expected)).toBe(true);
    expect(article.related.every((id) => ids.has(id))).toBe(true);
  }
  for (const workspace of [true, false]) {
    const menu = workspaceNavigation({ workspace, processes: workspace, staff: true });
    for (const item of menu.flatMap(({ to, children }) => children ?? [{ to }])) {
      const [path, search] = item.to.split("?");
      expect(ids.has(guideTopicFor(path, search)), item.to).toBe(true);
    }
  }
  expect(guideTopicFor("/tasks", "?status=assigned")).toBe("tasks");
  expect(guideTopicFor("/respondents/person/report/summary")).toBe("reports");
  expect(guideTopicFor("/respondents/person", "?section=attempts")).toBe("assign");
  expect(guideTopicFor("/respondents", "?dossier=person&dossierSection=care")).toBe("visit");
  expect(guideTopicFor("/respondents/person", "?section=certificates")).toBe("selection-materials");
  expect(guideTopicFor("/respondents/person", "?section=constructor")).toBe("people");
  expect(guideTopicFor("/testing", "?tab=methodics")).toBe("catalog");
  expect(guideTopicFor("/testing", "?tab=protocols")).toBe("selection-materials");
  expect(guideTopicFor("/questionnaires", "?tab=catalog")).toBe("catalog");
  expect(guideTopicFor("/care/visits/visit/basis")).toBe("transfer");
  expect(guideTopicFor("/care/visits/visit", "?registration=2")).toBe("registry");
  expect(guideTopicFor("/care/plans/plan")).toBe("plan");
  expect(guideTopicFor("/responsibility/periods/period")).toBe("transfer");
  expect(guideTopicFor("/selection", "?review=decision")).toBe("selection-review");
  expect(guideTopicFor("/selection", "?review=invalid")).toBe("selection");
  expect(guideTopicFor("/planning/ppsp")).toBe("training");
  expect(guideTopicFor("/planning/unexpected")).toBeNull();
  expect(guideTopicFor("/group-wellbeing")).toBeNull();
  expect(guideTopicFor("/test-session")).toBeNull();
});

test("one direction map covers each of the 28 articles and 23 goals exactly once", () => {
  const topicIds = guideDirections.flatMap(({ topics }) => topics);
  expect(topicIds).toHaveLength(28);
  expect([...topicIds].sort()).toEqual(articles.map(({ id }) => id).sort());
  const grouped = groupGuideItems(goals);
  expect(grouped.flatMap(({ items }) => items)).toHaveLength(23);
  expect(grouped.flatMap(({ items }) => items.map(({ id }) => id)).sort()).toEqual(goals.map(({ id }) => id).sort());
  expect(grouped.find(({ id }) => id === "documents").items.map(({ id }) => id)).toEqual(["person-report", "report", "registry"]);
  expect(grouped.find(({ id }) => id === "care").items.map(({ id }) => id)).toContain("transfer");
  expect(goals.filter(({ primary }) => primary).map(({ id }) => id)).toEqual(["people", "visit", "event", "case", "adapt", "test"]);
});

test("group entries and counts use only available articles and goals", () => {
  const list = (mode, capabilities) => groupGuideItems(searchArticles("", { mode, capabilities }))
    .map(({ id, items }) => [id, items.map((item) => item.id)]);
  const basic = new Map(list("basic", { fallback: true }));
  const workspace = new Map(list("workspace", { workspace: true, fallback: true }));
  const staff = new Map(list("processes", { workspace: true, processes: true, staff: true, selectionReview: true, feedbackInbox: true }));
  expect(basic.has("training")).toBe(false);
  expect(workspace.get("training")).toEqual(["training"]);
  expect(workspace.get("selection")).toEqual(["selection", "selection-materials"]);
  expect(staff.get("selection")).toContain("selection-review");
  expect(staff.get("account")).toEqual(expect.arrayContaining(["staff", "feedback-inbox"]));
  expect(staff.get("account")).not.toContain("feedback-send");
  expect(basic.get("account")).toEqual(["account", "appearance", "recovery-help"]);
  const options = (capabilities, topic) => groupGuideItems(availableGoals(capabilities, topic))
    .flatMap(({ items }) => items.map(({ id }) => id));
  const permissions = { workspace: true, registryGuidance: true, transferGuidance: true, staff: true };
  for (const id of ["registry", "transfer", "staff"]) {
    expect(options(permissions, "people")).not.toContain(id);
  }
  for (const id of ["registry", "transfer"]) {
    expect(options(permissions, id)).toContain(id);
    expect(options({}, id)).not.toContain(id);
  }
  expect(options({ admin: true, selectionReview: true })).toEqual(expect.arrayContaining(["staff", "review"]));
  expect(options({ workspace: false })).not.toContain("training");
});

test("search, related links and steps honor mode and capabilities", () => {
  const basic = { capabilities: { fallback: true, listCalendar: true }, mode: "basic" };
  const full = { capabilities: { workspace: true, processes: true, calendar: true,
    selectionReview: true, selectionReviewWrite: true, feedback: true }, mode: "processes" };
  const ids = (query, env) => searchArticles(query, env).map(({ id }) => id);
  expect(ids("КПС", basic)).toContain("people");
  expect(ids("СУПРОВІД", basic)).toEqual(expect.arrayContaining(["people", "visit", "plan", "transfer"]));
  for (const [phrase, topic] of [
    ["з чого почати", "first"], ["немає закріплення", "people"],
    ["немає доступу", "recovery-help"], ["не збереглося", "recovery-help"],
    ["порожній каталог", "assign"], ["відмовитися", "handoff"], ["очікує рішення", "selection-review"],
  ]) expect(ids(phrase, full)).toContain(topic);
  expect(ids("очікує рішення", basic)).not.toContain("selection-review");
  expect(ids("бланк", basic)).toContain("results");
  expect(ids("Повторне ППВ", basic)).not.toContain("selection-review");
  expect(ids("Повторне ППВ", full)).toContain("selection-review");
  for (const restricted of ["reports", "training", "staff"]) expect(ids("", basic)).not.toContain(restricted);
  expect(visibleArticle("selection", basic).related).not.toContain("selection-review");
  expect(visibleArticle("selection", full).entry).toContain("Напрями роботи");
  expect(visibleArticle("selection", basic).entry).toContain("Документи");
  expect(visibleArticle("selection", { ...full, mode: "pending" }).entry).toBeUndefined();
  expect(ids("Надіслати", basic)).not.toContain("feedback-send");
  expect(ids("Надіслати", full)).toContain("feedback-send");
  expect(ids("скан", basic)).toContain("results");
  expect(ids("оцінити результат", basic)).toContain("results");
  expect(ids("призначити", basic)).toContain("assign");
  expect(ids("Зберегти як чернетку", basic)).toContain("calendar");
  expect(visibleArticle("results", basic).steps.some((step) => step.conditional && step.when === "manualWrite")).toBe(true);
  const readonly = { ...basic, context: { topic: "results", capabilities: { manualWrite: false } } };
  expect(visibleArticle("results", readonly).steps.some((step) => step.when === "manualWrite")).toBe(false);
  expect(ids("Видати примірник", full)).not.toContain("reports");
  expect(ids("Видати примірник", { ...full, capabilities: { ...full.capabilities, issueReport: true } })).toContain("reports");
});

test("first steps use verified account keys and postpone the feedback invite until a new visit", async () => {
  await mount();
  expect(button("Написати відгук")).toBeUndefined();
  await click(button("Показати, куди натискати"));
  expect(container.querySelector(".guide-panel h2").textContent).toBe("Що хочете зробити?");
  expect(container.querySelectorAll(".guidance-goals li")).toHaveLength(6);
  expect(button("Призначити й провести тест")).toBeDefined();
  expect(localStorage.getItem("psy_workspace:verified-a:guide-intro:v1")).toBe("1");
  expect(localStorage.length).toBe(1);
  await click(container.querySelector('[aria-label="Закрити інструкцію"]'));
  expect(button("Написати відгук")).toBeUndefined();
  await mount(first, false);
  await mount();
  expect(button("Написати відгук")).toBeUndefined();
  await click(button("Робочий стіл"));
  expect(button("Написати відгук")).toBeDefined();
  await mount(second);
  expect(button("Показати, куди натискати")).toBeDefined();
  expect(localStorage.getItem("psy_workspace:verified-b:guide-intro:v1")).toBeNull();
});

test("failed localStorage write still allows dismissing introductions for this session", async () => {
  vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("storage"); });
  await mount();
  await click(button("Працювати самостійно", container.querySelector(".guide-intro")));
  await mount(first, false);
  await mount();
  expect(button("Показати, куди натискати")).toBeUndefined();
  await mount(second);
  expect(button("Показати, куди натискати")).toBeDefined();
});

test("form topic takes precedence, retains the form and resets on account change", async () => {
  await mount();
  const textarea = container.querySelector("textarea");
  await act(() => fireEvent.change(textarea, { target: { value: "Синтетичний текст" } }));
  const launch = container.querySelector(".guide-form-trigger");
  await click(launch);
  const panel = container.querySelector(".guide-panel");
  expect(panel.querySelector("h2").textContent).toBe("Взяти, виконати або перевірити задачу");
  expect(panel.textContent).toContain("Здати на перевірку");
  await click(button("Усі теми", panel));
  expect(panel.querySelector("h2").textContent).toBe("Усі теми");
  await click(button("Перші кроки", panel));
  expect(document.activeElement.textContent).toBe("Перші кроки");
  await act(() => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", {
    key: "Escape", bubbles: true, cancelable: true,
  })));
  expect(container.querySelector(".guide-panel")).toBeNull();
  expect(container.querySelector("textarea")).toBe(textarea);
  expect(textarea.value).toBe("Синтетичний текст");
  await click(launch);
  await mount(second);
  expect(container.querySelector(".guide-panel")).toBeNull();
});

test("topic index keeps its groups, query, position and opening button through related articles", async () => {
  await mount();
  await click(container.querySelector(".topbar-guide"));
  const panel = container.querySelector(".guide-panel");
  const body = panel.querySelector(".guide-panel-body");
  await click(button("Усі теми", panel));
  const group = (name) => [...panel.querySelectorAll("[aria-expanded]")].find((item) => item.textContent.startsWith(name));
  expect(group("Початок роботи").getAttribute("aria-expanded")).toBe("true");
  await click(group("Кабінет і допомога"));
  body.scrollTop = 260;
  await click(panel.querySelector('[data-guide-return="recovery-help"]'));
  expect(body.scrollTop).toBe(0);
  await click(button("Вхід, профіль і завершення роботи", panel));
  await click(button("Усі теми", panel));
  expect(body.scrollTop).toBe(260);
  expect(document.activeElement.dataset.guideReturn).toBe("recovery-help");
  const field = panel.querySelector("input");
  await act(() => fireEvent.change(field, { target: { value: "супровід" } }));
  expect(group("Кабінет і допомога")).toBeUndefined();
  expect(panel.querySelector('[data-guide-return="transfer"] small').textContent).toBe("Супровід · КПС і прийом");
  body.scrollTop = 86;
  await click(panel.querySelector('[data-guide-return="transfer"]'));
  await click(button("Усі теми", panel));
  expect(body.scrollTop).toBe(86);
  expect(field.isConnected).toBe(false);
  expect(panel.querySelector("input").value).toBe("супровід");
  expect(document.activeElement.dataset.guideReturn).toBe("transfer");
  await click(panel.querySelector('[aria-label="Очистити пошук"]'));
  expect(document.activeElement).toBe(panel.querySelector("input"));
  expect(group("Кабінет і допомога").getAttribute("aria-expanded")).toBe("true");
});

test("returning from a goal preview restores the full goal list and the contextual article", async () => {
  await mount();
  await click(container.querySelector(".topbar-guide"));
  const panel = container.querySelector(".guide-panel");
  const body = panel.querySelector(".guide-panel-body");
  await click(panel.querySelector('[data-guide-return="task"]'));
  expect(document.activeElement.textContent).toBe("Створити або виконати задачу");
  await click(button("До теми", panel));
  expect(document.activeElement.dataset.guideReturn).toBe("task");
  await click(button("Усі завдання", panel));
  expect(panel.querySelector("h2").textContent).toBe("Покрокові завдання");
  const planning = [...panel.querySelectorAll("button[aria-expanded]")].find((item) => item.textContent.startsWith("Початок роботи"));
  await click(planning);
  body.scrollTop = 194;
  await click(panel.querySelector('[data-guide-return="task"]'));
  expect(body.scrollTop).toBe(0);
  await click(button("До робочих завдань", panel));
  expect(body.scrollTop).toBe(194);
  expect(document.activeElement.dataset.guideReturn).toBe("task");
  expect(planning.isConnected).toBe(false);
  expect(document.activeElement.closest("ul").hidden).toBe(false);
  await act(() => fireEvent.keyDown(document.activeElement, { key: "Escape" }));
  expect(container.querySelector(".guide-panel")).toBeNull();
});

test("guidance text only resolves explicit, unique keys", () => {
  const keys = articles.flatMap(({ steps }) => steps.map(({ guide }) => guide).filter(Boolean));
  expect(keys.length).toBeGreaterThan(0);
  expect(new Set(keys).size).toBe(keys.length);
  expect(guidanceText()).toBeUndefined();
  expect(guidanceText("unknown")).toBeUndefined();
  expect(guidanceText("people.search")[0]).toContain("Пошук");
  expect(availableGoals({ workspace: false }).map(({ id }) => id)).not.toContain("report");
  expect(availableGoals({ workspace: false }).map(({ id }) => id)).toEqual(expect.arrayContaining(["test", "paper", "event-update"]));
  expect(availableGoals({ workspace: false }).map(({ id }) => id)).not.toContain("person-report");
  expect(availableGoals({ workspace: true }).map(({ id }) => id)).toContain("person-report");
  expect(availableGoals({}, "registry").map(({ id }) => id)).not.toContain("registry");
  expect(availableGoals({ registryGuidance: true }, "registry").map(({ id }) => id)).toContain("registry");
});

test("late or unrelated responses cannot confirm a step", () => {
  const token = Symbol("active");
  const visit = { token, goal: goals.find(({ id }) => id === "visit"), records: { visit: "morning", person: "chosen" }, confirmed: {} };
  expect(acceptGuidance(visit, Symbol("old"), "attempt.review", { visit: "morning" })).toBe(visit);
  expect(acceptGuidance(visit, token, "attempt.review", { visit: "afternoon" })).toBe(visit);
  const optional = acceptGuidance(visit, token, "attempt.review", { visit: "morning", person: undefined });
  expect(optional.records.person).toBe("chosen");
  expect(acceptGuidance(optional, token, "attempt.review", { visit: "morning", person: "other" })).toBe(optional);
  expect(acceptGuidance(visit, token, "event.plan", { visit: "morning" })).toBe(visit);
  expect(acceptGuidance(visit, token, "attempt.review", { visit: "morning", attempt: "reviewed" })).toMatchObject({
    confirmed: { "attempt.review": true }, records: { visit: "morning", attempt: "reviewed" },
  });
  const plan = { token, goal: goals.find(({ id }) => id === "plan"), records: { visit: "original" }, confirmed: {} };
  expect(acceptGuidance(plan, token, "plan.contact", { visit: "different", nextVisit: "next" })).toBe(plan);
  expect(acceptGuidance(plan, token, "plan.contact", { visit: "original", nextVisit: "next" })).toMatchObject({
    confirmed: { "plan.contact": true }, records: { visit: "original", nextVisit: "next" },
  });
});

function Points() {
  const [disabled, setDisabled] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setDisabled(!disabled)}>Змінити доступність</button>
      <section>
        <GuideSlot goals="people" action="Відкрийте список." target="demo" />
        <button type="button" data-guide="demo" aria-describedby="previous" disabled={disabled}>Наступний елемент</button>
      </section>
      <section hidden>
        <GuideSlot goals="people" action="Прихований крок" priority={99} />
      </section>
    </>
  );
}

test("a hidden slot cannot win and disabling a target removes the outline and restores ARIA", async () => {
  await act(() => root.render(<MemoryRouter><WorkspaceGuide user={first}>
    <GuideDashboardInvite />
    <Points />
  </WorkspaceGuide></MemoryRouter>));
  await click(button("Показати, куди натискати"));
  await click(button("Знайти людину"));
  await click(button("Почати покроково"));
  const hint = within(container).getByRole("complementary", { name: "Покрокова настанова" });
  const status = within(hint).getByRole("status");
  expect(status.textContent).toContain("Знайти людину");
  expect(status.textContent).toContain("Крок 1");
  expect(within(hint).queryByText("Підказка ·")).toBeNull();
  expect(hint.textContent).toContain("Відкрийте список.");
  expect(hint.textContent).not.toContain("Прихований крок");
  expect(hint.textContent).not.toContain("Відкриється картка вибраної людини");
  const target = button("Наступний елемент");
  expect(target.classList.contains("guidance-target")).toBe(true);
  expect(button("Показати на екрані").hidden).toBe(false);
  expect(target.getAttribute("aria-describedby")).toMatch(/^previous /);
  await click(button("Змінити доступність"));
  expect(target.classList.contains("guidance-target")).toBe(false);
  expect(button("Показати на екрані").hidden).toBe(true);
  expect(target.getAttribute("aria-describedby")).toBe("previous");
  await click(button("Змінити доступність"));
  expect(target.classList.contains("guidance-target")).toBe(true);
});

function AmbientSurface({ onTarget }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [overlay, setOverlay] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  return <WorkspaceGuide user={first} overlay={overlay}>
    <GuideTrigger topbar />
    <button onClick={() => navigate("/profile")}>Відкрити профіль</button>
    <button onClick={() => setFormOpen(true)}>Відкрити форму</button>
    <button onClick={() => setMenuOpen(!menuOpen)}>Мобільне меню</button>
    <main inert={menuOpen} className="content">
      <GuidanceHost obscured={menuOpen} />
      {pathname === "/respondents" && <section className="toolbar-actions">
        <GuideSlot ambient goals="people" action="Знайдіть людину за прізвищем." target="search" />
        <GuideSlot goals="work" action="Чужа настанова" priority={99} />
        <button data-guide="search" aria-describedby="original" onClick={onTarget}>Пошук</button>
      </section>}
      <section hidden><GuideSlot ambient goals="people" priority={99} action="Прихований крок" /></section>
    </main>
    {formOpen && <aside className="drawer" ref={setOverlay}>
      <div className="drawer-head"><button onClick={() => setFormOpen(false)}>Закрити форму</button></div>
      <div className="drawer-body">
        <GuideSlot ambient goals="person-new" action="Заповніть анкету." />
        <input aria-label="Прізвище" />
      </div>
    </aside>}
  </WorkspaceGuide>;
}

test("ordinary contextual guidance is in a separate row, focuses only when requested and follows navigation", async () => {
  const onTarget = vi.fn();
  await act(() => root.render(<MemoryRouter initialEntries={["/respondents"]}><AmbientSurface onTarget={onTarget} /></MemoryRouter>));
  expect(container.querySelectorAll(".guidance-hint")).toHaveLength(1);
  const hint = within(container).getByRole("complementary", { name: "Підказка" });
  expect(hint.closest("#oscar-guidance-page")).not.toBeNull();
  expect(within(hint).getByText("Підказка ·").getAttribute("aria-hidden")).toBe("true");
  expect(hint.textContent).toContain("Знайдіть людину за прізвищем");
  expect(hint.textContent).not.toContain("Крок");
  expect(container.querySelector(".toolbar-actions .guidance-hint")).toBeNull();
  const target = button("Пошук");
  expect(target.classList.contains("guidance-target")).toBe(false);
  target.scrollIntoView = vi.fn();
  await click(button("Показати на екрані"));
  expect(document.activeElement).toBe(target);
  expect(onTarget).not.toHaveBeenCalled();
  expect(target.classList.contains("guidance-target")).toBe(true);
  expect(within(container).getByRole("button", { name: "Пошук", description: "Знайдіть людину за прізвищем." })).toBe(target);
  await click(container.querySelector('[aria-label="Згорнути підказку"]'));
  expect(container.querySelector(".guidance-hint")).toBeNull();
  expect(within(container).getByRole("button", { name: "Підказка", expanded: false })).toBeTruthy();
  expect(target.getAttribute("aria-describedby")).toBe("original");
  await click(button("Відкрити профіль"));
  const fallback = within(container).getByRole("complementary", { name: "Підказка" });
  expect(within(fallback).getByText("Підказка ·").getAttribute("aria-hidden")).toBe("true");
  expect(fallback.textContent).toContain("облікового запису");
  expect(within(fallback).queryByRole("button", { name: "Показати на екрані" })).toBeNull();
});

test("a drawer owns the single contextual row and closing it restores the page context", async () => {
  await act(() => root.render(<MemoryRouter initialEntries={["/respondents"]}><AmbientSurface /></MemoryRouter>));
  const pageHost = container.querySelector("#oscar-guidance-page");
  vi.spyOn(pageHost, "getBoundingClientRect").mockReturnValue({ height: 68.5 });
  observers.get(pageHost)();
  await act(async () => { button("Відкрити форму").click(); });
  expect(pageHost.children).toHaveLength(0);
  expect(pageHost.style.getPropertyValue("--guidance-reserved-height")).toBe("68.5px");
  expect(container.querySelectorAll(".guidance-hint")).toHaveLength(1);
  const hint = container.querySelector(".guidance-hint");
  expect(hint.closest(".drawer-body > .guidance-region-drawer")).not.toBeNull();
  expect(hint.textContent).toContain("Заповніть анкету");
  const field = container.querySelector('input[aria-label="Прізвище"]');
  fireEvent.change(field, { target: { value: "Навчальний" } });
  expect(field.value).toBe("Навчальний");
  await click(button("Закрити форму"));
  expect(container.querySelectorAll(".guidance-hint")).toHaveLength(1);
  expect(container.querySelector(".guidance-hint").closest("#oscar-guidance-page")).not.toBeNull();
  await act(() => new Promise(requestAnimationFrame));
  expect(pageHost.hasAttribute("data-reserved")).toBe(false);
});

test("mobile navigation preserves the page hint area while the background is inert", async () => {
  await act(() => root.render(<MemoryRouter initialEntries={["/respondents"]}><AmbientSurface /></MemoryRouter>));
  const pageHost = container.querySelector("#oscar-guidance-page");
  vi.spyOn(pageHost, "getBoundingClientRect").mockReturnValue({ height: 91 });
  observers.get(pageHost)();
  await click(button("Мобільне меню"));
  expect(pageHost.closest("main").hasAttribute("inert")).toBe(true);
  expect(pageHost.style.getPropertyValue("--guidance-reserved-height")).toBe("91px");
  await click(button("Мобільне меню"));
  expect(pageHost.closest("main").hasAttribute("inert")).toBe(false);
  await act(() => new Promise(requestAnimationFrame));
  expect(pageHost.hasAttribute("data-reserved")).toBe(false);
  expect(pageHost.querySelector(".guidance-hint")).not.toBeNull();
});
