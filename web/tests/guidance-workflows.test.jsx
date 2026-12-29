import { useLayoutEffect, useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MantineProvider } from "@mantine/core";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { adaptation, assignments, care, events, questionnaires, selection, testing, users, workflow, workspace } from "../src/api/index.js";
import { AdaptationSection } from "../src/components/Adaptation.jsx";
import { ResponsibilityPage } from "../src/components/SubjectTransfer.jsx";
import { CaseJournal } from "../src/pages/SelectionCases.jsx";
import EventForm from "../src/components/EventForm.jsx";
import PersonProcess from "../src/components/PersonProcess.jsx";
import CareVisit from "../src/pages/CareVisit.jsx";
import Questionnaires, { AttemptResultPage } from "../src/pages/Questionnaires.jsx";
import { RespondentForm } from "../src/pages/Respondents.jsx";
import { GuidanceProvider, GuidanceFallback } from "../src/help/Guidance.jsx";
import { GuideContext } from "../src/help/guide-context.js";
import { useGuidance } from "../src/help/guidance-context.js";
import { goals } from "../src/help/guidance.js";

const psychologist = { id: "psy", role: "psychologist" };
const person = { id: "person", username: "demo", is_active: true, last_name: "Демо", first_name: "Учасник" };
const environment = { capabilities: { workspace: true } };
const hint = () => within(screen.getByRole("complementary", { name: "Покрокова настанова" }));
const button = (name) => screen.getByRole("button", { name, exact: true });

function Start({ goal, records, testOnly }) {
  const guidance = useGuidance();
  return <button onClick={() => guidance.start({ ...goals.find((item) => item.id === goal), testOnly }, records)}>Почати настанову</button>;
}

function WithOverlay({ children }) {
  const [overlay, setOverlay] = useState(null);
  useLayoutEffect(() => {
    queueMicrotask(() => setOverlay(document.querySelector(".drawer")));
  }, []);
  return <GuidanceProvider environment={environment} overlay={overlay}>{children}</GuidanceProvider>;
}

function open(element, goal, { path = "*", entry = "/", show, records, testOnly } = {}) {
  const router = createMemoryRouter([{
    path, element: <GuideContext.Provider value={{ show }}>
      <WithOverlay>
        <Start goal={goal} records={records} testOnly={testOnly} />
        <GuidanceFallback mode="processes" navigationOpen />
        {element}
      </WithOverlay>
    </GuideContext.Provider>,
  }], { initialEntries: [entry] });
  render(<MantineProvider env="test"><RouterProvider router={router} /></MantineProvider>);
  return userEvent.setup();
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{ width: 5, height: 5 }]);
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("matchMedia", () => ({
    matches: false, addEventListener() {}, removeEventListener() {},
  }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Unexpected request")));
  vi.spyOn(users, "get").mockResolvedValue(person);
  vi.spyOn(users, "categoryFacts").mockResolvedValue([]);
  vi.spyOn(workspace, "draft").mockResolvedValue({ version: 0, fields: {} });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("loads the saved portrait before editing a directory row and sends an explicit removal", async () => {
  let resolveDetail;
  users.get.mockImplementationOnce(() => new Promise(resolve => { resolveDetail = resolve; }));
  const update = vi.spyOn(users, "update").mockResolvedValue(person);
  const saved = vi.fn();
  const user = open(<RespondentForm user={person} currentUser={psychologist} onSaved={saved} />, "people");
  const drawer = (await screen.findByText("Завантаження даних респондента…")).closest(".drawer");
  const close = within(drawer).getByRole("button", { name: "Закрити" });
  await act(() => resolveDetail({ ...person, photo: "data:image/png;base64,abc", can_edit_respondent: true }));
  const remove = await screen.findByRole("button", { name: "Прибрати фото" });
  expect(users.get).toHaveBeenCalledWith(person.id);
  expect(remove.closest(".drawer")).toBe(drawer);
  expect(within(drawer).getByRole("button", { name: "Закрити" })).toBe(close);
  await user.click(remove);
  expect(screen.queryByRole("button", { name: "Прибрати фото" })).toBeNull();
  await user.click(button("Зберегти"));
  expect(update).toHaveBeenCalledWith(person.id, expect.objectContaining({ photo: null }));
  expect(saved).toHaveBeenCalledWith(person.id);
});

it("focuses the blocked visit's own access control and stays in the same card", async () => {
  vi.spyOn(testing, "work").mockResolvedValue({ items: [], can_view_care: false, can_start_visit: false });
  vi.spyOn(assignments, "list").mockResolvedValue([]);
  vi.spyOn(assignments, "options").mockResolvedValue([]);
  const show = vi.fn();
  const user = open(<PersonProcess respondentId="person" currentUser={psychologist} presentation="page" />, "visit", { show });
  const access = await screen.findByRole("button", { name: "Переглянути закріплення" });
  await user.click(button("Почати настанову"));
  await user.click(hint().getByRole("button", { name: "Показати на екрані" }));
  expect(document.activeElement).toBe(access);
  expect(access.classList.contains("guidance-target")).toBe(true);
  expect(access.hasAttribute("aria-describedby")).toBe(true);
  await user.keyboard("{Enter}");
  await hint().findByText(/уповноваженого керівника/);
  expect(hint().queryByText(/У меню виберіть/)).toBeNull();
  expect(screen.queryByRole("button", { name: /Закріпити|Новий прийом/ })).toBeNull();
  await user.click(hint().getByRole("button", { name: "Докладніше" }));
  expect(show.mock.calls[0][1]).toBe("people");
});

it("offers retry for an unavailable assignment list before suggesting a manager", async () => {
  vi.spyOn(assignments, "list").mockRejectedValueOnce(new Error("Збій читання")).mockResolvedValue([]);
  vi.spyOn(assignments, "options").mockResolvedValue([]);
  const user = open(<PersonProcess respondentId="person" currentUser={psychologist} presentation="page" activeTab="access" />, "visit");
  await user.click(button("Почати настанову"));
  await hint().findByText(/Не вдалося перевірити/);
  expect(hint().queryByText(/керівника/)).toBeNull();
  await user.click(button("Спробувати ще раз"));
  await hint().findByText(/уповноваженого керівника/);
});

it("keeps the person tabs and report controls mounted while loading filtered history", async () => {
  let finish;
  const history = { items: [], can_view_summary: true, can_view_testing_report: true };
  vi.spyOn(testing, "history").mockResolvedValueOnce(history)
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const user = open(<PersonProcess respondentId="person" currentUser={psychologist} presentation="page" activeTab="history" />, "person-report");
  const report = await screen.findByRole("button", { name: "Звіт за тестуванням" });
  const tab = button("Історія");
  await user.selectOptions(screen.getByLabelText("Тип запису"), "visit");
  expect(button("Історія")).toBe(tab);
  expect(button("Звіт за тестуванням")).toBe(report);
  expect(report.disabled).toBe(true);
  await act(async () => finish(history));
  expect(report.disabled).toBe(false);
});

it("keeps the screening step on the named participants and uses the selected person", async () => {
  vi.spyOn(events, "get").mockResolvedValue({
    id: "screen", date: "2026-03-05", activity_type: "screening", content: "Навчальний скринінг",
    status: "planned", participants: ["one", "two"].map((id) => ({ user_id: id, user: { id, username: id } })),
    psychologist: { id: "psy", username: "demo" },
  });
  vi.spyOn(events, "hrOfficers").mockResolvedValue([]);
  vi.spyOn(events, "warnings").mockResolvedValue([]);
  const paper = vi.fn();
  const user = open(<EventForm currentUser={psychologist} eventId="screen" onScreeningResult={paper} />, "screen");
  await screen.findByText("Групові дослідження");
  await user.click(button("Почати настанову"));
  await hint().findByText(/Виберіть учасника цього заходу/);
  await user.click(hint().getByRole("button", { name: "Показати на екрані" }));
  const participants = screen.getByLabelText("Респондент", { selector: "select" });
  expect(document.activeElement).toBe(participants);
  await user.selectOptions(participants, "two");
  await hint().findByText(/Звірте ім’я учасника/);
  await user.click(button("Внести результат із бланка"));
  expect(paper).toHaveBeenCalledWith(expect.objectContaining({ id: "screen" }), "two");
});

it.each([[0, /Спершу внесіть дані цього прийому/], [1, /Створити план допомоги/]])(
  "guides the plan within calendar visit revision %i",
  async (revision, message) => {
    vi.spyOn(care, "visit").mockResolvedValue({
      event_id: "visit", respondent_id: "person", revision, status: "confirmed",
      person: "Навчальний приклад", can_write: true, certificates: [],
      notes: { service: "consultation", basis: "", place: "" },
    });
    const user = open(<CareVisit currentUser={psychologist} />, "plan", {
      path: "/care/visits/:id", entry: "/care/visits/visit",
    });
    await screen.findByRole("button", { name: "Зберегти запис" });
    await user.click(button("Почати настанову"));
    await hint().findByText(message);
    await user.click(hint().getByRole("button", { name: "Показати на екрані" }));
    expect(document.activeElement).toBe(button(revision ? "Створити план допомоги" : "Зберегти запис"));
  },
);

const visitRecord = {
  event_id: "visit", respondent_id: "person", revision: 1, status: "confirmed",
  person: "Навчальний приклад", can_write: true, can_assign_tests: true,
  certificates: [], testing: [], notes: { service: "consultation", place: "Навчальний кабінет", conclusion: "" },
};

async function guideVisit(testOnly = false) {
  const user = open(<CareVisit currentUser={psychologist} />, "visit", {
    path: "/care/visits/:id", entry: "/care/visits/visit", testOnly,
  });
  await screen.findByRole("button", { name: "Зберегти запис" });
  await user.click(button("Почати настанову"));
  return user;
}

it("offers assignment before completion after saving a visit and can complete without a test", async () => {
  const saved = { ...visitRecord, revision: 2 };
  const completed = { ...saved, revision: 3, occurred: true, status: "completed", notes: { ...saved.notes, conclusion: "Навчальний висновок" } };
  vi.spyOn(care, "visit").mockResolvedValueOnce({ ...visitRecord, revision: 0 }).mockResolvedValueOnce(saved).mockResolvedValue(completed);
  const write = vi.spyOn(care, "save").mockResolvedValueOnce(saved).mockResolvedValueOnce(completed);
  const user = await guideVisit();
  await user.click(button("Зберегти запис"));
  await hint().findByText(/«Призначити тестування» до завершення прийому/);
  expect(hint().getByText(/Якщо тест не потрібен/)).toBeTruthy();
  await user.click(hint().getByRole("button", { name: "Показати на екрані" }));
  expect(document.activeElement).toBe(button("Призначити тестування"));
  await user.type(screen.getByLabelText("Висновок", { exact: true }), "Навчальний висновок");
  await hint().findByText(/Якщо тест не потрібен і зустріч відбулася/);
  await user.click(button("Завершити прийом"));
  await hint().findByText(/Прийом завершено/);
  expect(write).toHaveBeenLastCalledWith("visit", expect.objectContaining({ complete: true, notes: completed.notes }));
  expect(screen.queryByRole("button", { name: "Призначити тестування" })).toBeNull();
});

it.each([
  ["assigned", null, false, "visit.tests"],
  ["in_progress", null, false, "visit.tests"],
  ["scored", null, false, "visit.tests"],
  ["scored", "2026-12-22T10:00:00Z", false, "visit.conclusion"],
  ["scored", "2026-12-22T10:00:00Z", true, "visit.tests"],
])("guides a %s attempt with review %s and testOnly=%s to %s", async (status, reviewedAt, testOnly, target) => {
  vi.spyOn(care, "visit").mockResolvedValue({
    ...visitRecord, testing: [{ id: "attempt", kind: "attempt", status, title: "Навчальна редакція" }],
  });
  const detail = vi.spyOn(questionnaires, "detail").mockResolvedValue({ reviewed_at: reviewedAt, conclusion: reviewedAt ? "Навчальний висновок" : null });
  const user = await guideVisit(testOnly);
  if (target === "visit.conclusion") {
    await hint().findByText("Оцінений тест є в цьому прийомі.");
  } else {
    await hint().findByText(/У «Тестування цього прийому»/);
  }
  await user.click(hint().getByRole("button", { name: "Показати на екрані" }));
  expect(document.activeElement.dataset.guide).toBe(target);
  expect(detail).toHaveBeenCalledTimes(status === "scored" && !testOnly ? 1 : 0);
  if (target === "visit.conclusion") {
    await user.keyboard("Навчальний висновок");
    await user.click(hint().getByRole("button", { name: "Показати на екрані" }));
    expect(document.activeElement).toBe(button("Завершити прийом"));
  }
});

it.each([0, 12])("guides cancellation when the catalog contains %i drafts and no active editions", async (count) => {
  vi.spyOn(questionnaires, "catalog").mockResolvedValue(Array.from({ length: count }, (_, i) => ({
    id: String(i), title: "Демо", status: "draft",
  })));
  vi.spyOn(questionnaires, "list").mockResolvedValue({ items: [], total: 0 });
  vi.spyOn(testing, "listMethodics").mockResolvedValue([]);
  const user = open(<Questionnaires currentUser={psychologist} respondentId="person" autoNew="1" />, "test");
  await user.click(button("Почати настанову"));
  await hint().findByText(/Активних електронних редакцій немає/);
  const edition = screen.getByLabelText("Методика та редакція");
  expect(edition.disabled).toBe(true);
  expect(edition.options.length).toBe(1);
  expect(edition.classList.contains("guidance-target")).toBe(false);
  await user.click(hint().getByRole("button", { name: "Показати на екрані" }));
  expect(document.activeElement).toBe(button("Скасувати"));
});

it("separates catalog loading and failure and clears the error after retry", async () => {
  let rejectCatalog;
  vi.spyOn(questionnaires, "catalog")
    .mockReturnValueOnce(new Promise((_, reject) => { rejectCatalog = reject; }))
    .mockResolvedValue([{ id: "published", version: "1", status: "published", title: "Навчальна редакція" }]);
  vi.spyOn(questionnaires, "list").mockResolvedValue({ items: [], total: 0 });
  vi.spyOn(testing, "listMethodics").mockResolvedValue([]);
  const user = open(<Questionnaires currentUser={psychologist} respondentId="person" autoNew="1" />, "test");
  await user.click(button("Почати настанову"));
  await hint().findByText(/Завантажуємо перелік/);
  expect(hint().queryByRole("button", { name: "Показати на екрані" })).toBeNull();
  rejectCatalog(new Error("Збій читання каталогу"));
  await hint().findByText(/Не вдалося завантажити перелік/);
  expect(hint().queryByText(/Активних електронних редакцій немає/)).toBeNull();
  await user.click(button("Спробувати ще раз"));
  await hint().findByText(/Оберіть «Методика та редакція»/);
  expect(screen.getByLabelText("Методика та редакція").disabled).toBe(false);
});

it("opens the handoff article in a visit and waits for the respondent screen", async () => {
  vi.spyOn(workflow, "attemptAssessment").mockResolvedValue(null);
  vi.spyOn(questionnaires, "detail").mockResolvedValue({
    id: "attempt", status: "assigned", revision: 1, title: "Навчальна редакція",
    respondent_id: "person", respondent_name: "Демо Учасник", care_visit_id: "visit", warnings: [],
  });
  const show = vi.fn();
  const user = open(<AttemptResultPage currentUser={psychologist} />, "visit", {
    path: "/questionnaires/:id", entry: "/questionnaires/attempt", show,
  });
  await screen.findByRole("button", { name: "Передати екран респонденту" });
  await user.click(button("Почати настанову"));
  await hint().findByText(/коли побачите «Інструкція до тестування»/);
  await user.click(hint().getByRole("button", { name: "Докладніше" }));
  expect(show.mock.calls[0][1]).toBe("handoff");
});

it("focuses the first missing required field for a family record before suggesting creation", async () => {
  const user = open(<RespondentForm currentUser={psychologist} />, "person-new");
  await user.click(button("Почати настанову"));
  await user.type(screen.getByLabelText("Прізвище"), "Демо");
  await user.type(screen.getByLabelText("Ім'я"), "Учасник");
  await user.selectOptions(screen.getByLabelText("Категорія особового складу"), "family");
  await hint().findByText(/Заповніть поле «Родинний зв’язок»/);
  await user.click(hint().getByRole("button", { name: "Показати на екрані" }));
  expect(document.activeElement).toBe(screen.getByLabelText("Родинний зв’язок"));
  await user.keyboard("Навчальний зв’язок");
  await hint().findByText(/Заповніть поле «Підстава зміни»/);
  await user.type(screen.getByLabelText("Підстава зміни"), "Навчальна підстава");
  await hint().findByText(/Звірте введені дані/);
  const create = button("Створити й відкрити досьє");
  expect(create.closest(".drawer-footer").contains(hint().getByText(/Звірте введені дані/))).toBe(false);
  await user.click(hint().getByRole("button", { name: "Показати на екрані" }));
  expect(document.activeElement).toBe(create);
  await user.click(hint().getByRole("button", { name: "Згорнути підказку" }));
  expect(button("Продовжити настанову").closest(".drawer-footer")).toBeNull();
});

it.each([null, "2026-12-22"])("uses a neutral visit result title with reviewed_at=%s", async (reviewedAt) => {
  vi.spyOn(questionnaires, "detail").mockResolvedValue({
    id: "attempt", status: "scored", title: "Навчальна редакція", revision: 1,
    respondent_id: "person", care_visit_id: "visit", reviewed_at: reviewedAt, conclusion: reviewedAt ? "Навчальний висновок" : null,
    calculation: { validity: "not_evaluated", warnings: [] }, warnings: [],
  });
  const user = open(<AttemptResultPage currentUser={psychologist} />, "visit", {
    path: "/questionnaires/:id", entry: "/questionnaires/attempt",
  });
  await user.click(await screen.findByRole("button", {
    name: reviewedAt ? "Продовжити настанову з повернення" : "Продовжити настанову з оцінки",
  }));
  expect(await hint().findByText("Звірити результат тестування у прийомі")).toBeTruthy();
});

it("names and saves the two changed care records independently", async () => {
  const plan = { id: "plan", revision: 1, notes: { state: "active", request: "Початковий запит", consent: "declined", consent_date: "2026-12-22" } };
  const initial = { ...visitRecord, plan };
  const notes = { ...initial.notes, conclusion: "Навчальний запис" };
  vi.spyOn(care, "visit").mockResolvedValueOnce(initial).mockResolvedValue({ ...initial, revision: 2, notes });
  const saveVisit = vi.spyOn(care, "save").mockResolvedValue({ revision: 2, notes });
  const savePlan = vi.spyOn(care, "plan").mockResolvedValue({ ...plan, revision: 2, notes: { ...plan.notes, request: "Змінений запит" } });
  const user = open(<CareVisit currentUser={psychologist} />, "visit", {
    path: "/care/visits/:id", entry: "/care/visits/visit",
  });
  await user.type(await screen.findByLabelText("Висновок", { exact: true }), notes.conclusion);
  expect(screen.getByText(/^Спочатку збережіть запис прийому/)).toBeTruthy();
  const request = screen.getByLabelText("Запит", { exact: true });
  await user.clear(request);
  await user.type(request, "Змінений запит");
  expect(screen.getByText(/^Збережіть запис прийому та план допомоги/)).toBeTruthy();
  const assign = button("Призначити тестування");
  const next = button("Запланувати наступний контакт");
  expect(assign.disabled && next.disabled).toBe(true);
  await user.click(button("Зберегти запис"));
  await screen.findByText(/^Збережіть план допомоги, щоб запланувати наступний контакт або призначити тестування/);
  expect(assign.disabled && next.disabled).toBe(true);
  await user.click(button("Зберегти план"));
  await screen.findByText("План збережено");
  expect(saveVisit).toHaveBeenCalledTimes(1);
  expect(savePlan).toHaveBeenCalledExactlyOnceWith("visit", expect.objectContaining({ revision: 1 }));
  expect(assign.disabled || next.disabled).toBe(false);
});

it.each([false, true])("retains the selection registration key after the PPV denial, previously uncertain=%s", async (lost) => {
  vi.spyOn(selection, "list").mockResolvedValue({ items: [], owners: [], can_create: true });
  vi.spyOn(selection, "pending").mockResolvedValue([]);
  const put = vi.spyOn(selection, "create");
  if (lost) put.mockRejectedValueOnce(new TypeError("Втрата відповіді"));
  put.mockRejectedValueOnce(Object.assign(new Error("Потрібне чинне закріплення за ППВ"), { status: 403 }));
  put.mockImplementationOnce(() => new Promise(() => {}));
  const user = open(<CaseJournal />, "case", { entry: "/selection?respondent=person" });
  await user.click(button("Почати настанову"));
  await user.click(await screen.findByRole("button", { name: "Зареєструвати справу" }));
  await user.click(screen.getByRole("checkbox", { name: /телефон/i }));
  await user.click(button("Зберегти справу"));
  if (lost) await user.click(await screen.findByRole("button", { name: "Повторити збереження" }));
  await screen.findByText(/Зверніться до уповноваженого керівника. Після оформлення збережіть справу в цій формі/);
  expect(hint().queryByRole("button", { name: "Показати на екрані" })).toBeNull();
  const phone = screen.getByRole("checkbox", { name: /телефон/i });
  expect(phone.checked).toBe(true);
  expect(phone.matches(":disabled")).toBe(lost);
  await user.click(button(lost ? "Повторити збереження" : "Зберегти справу"));
  for (const call of put.mock.calls) expect(call).toEqual(put.mock.calls[0]);
});

it.each([
  [true, false, /Зверніться до адміністратора, який має право відкривати періоди адаптації/],
  [false, false, /Створення періоду адаптації зараз вимкнено в налаштуваннях системи/],
  [true, true, /Зареєстрованих періодів адаптації немає/],
])("explains an empty adaptation list with writes=%s and create=%s", async (canWrite, canCreate, message) => {
  vi.spyOn(adaptation, "list").mockResolvedValue({ items: [], can_write: canWrite, can_create: canCreate });
  open(<AdaptationSection respondentId="person" />, "adapt");
  expect(await screen.findByText(message)).toBeTruthy();
  expect(!!screen.queryByRole("button", { name: "Додати період" })).toBe(canCreate);
  if (!canWrite) expect(screen.queryByText(/Зверніться до адміністратора/)).toBeNull();
});

it.each(["empty", "option", "scheduled"])("explains the plan transfer state %s on its own page", async (state) => {
  vi.spyOn(assignments, "mandateContext").mockResolvedValue({
    id: "plan", person: "Навчальний приклад", responsible: "Психолог",
    transfer_options: state === "option" ? [{ id: "staff", name: "Олена Мельник" }] : [],
    mandate: state === "scheduled" ? { id: "mandate", start_date: "2026-12-23", end_date: "2026-12-30" } : null,
  });
  const user = open(<ResponsibilityPage />, "transfer", {
    path: "/responsibility/:kind/:id", entry: "/responsibility/plans/plan",
  });
  await screen.findByText("Навчальний приклад · Психолог");
  if (state === "empty") {
    expect(screen.getByText(/немає доступних дій передачі/)).toBeTruthy();
  } else {
    await user.click(screen.getByText("Передача плану", { exact: true }));
    expect(screen.queryByText(/немає доступних дій передачі/)).toBeNull();
    if (state === "option") expect(screen.getByRole("option", { name: "Олена Мельник" })).toBeTruthy();
    if (state === "scheduled") expect(screen.getByText(/Заплановано передачу · 23.12.2026 – 30.12.2026/)).toBeTruthy();
  }
});
