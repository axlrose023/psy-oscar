import { useLayoutEffect, useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MantineProvider } from "@mantine/core";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { assignments, care, events, questionnaires, testing, users, workspace } from "../src/api/index.js";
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
  const detail = vi.spyOn(questionnaires, "detail").mockResolvedValue({ reviewed_at: reviewedAt });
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
});
