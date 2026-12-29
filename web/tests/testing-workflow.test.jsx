import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MantineProvider } from "@mantine/core";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import SupervisedTestPage from "../src/pages/SupervisedTest.jsx";
import QuestionnairesPage, {
  AttemptResultPage,
} from "../src/pages/Questionnaires.jsx";
import QuestionnaireEditor from "../src/components/QuestionnaireEditor.jsx";
import LoginPage from "../src/pages/Login.jsx";
import RespondentsPage from "../src/pages/Respondents.jsx";
import PpvCertificateForm from "../src/components/PpvCertificateForm.jsx";
import TestResultForm from "../src/components/TestResultForm.jsx";
import PsychologistsPage from "../src/pages/Psychologists.jsx";
import {
  questionnaires,
  supervised,
  testing,
  users,
  login,
  events,
  handoffOrigin,
  workflow,
} from "../src/api/index.js";

vi.mock("../src/api/index.js", async (importOriginal) => ({
  selection: { containing: async () => null },
  handoffOrigin: (await importOriginal()).handoffOrigin,
  workflow: { attemptAssessment: vi.fn() },
  supervised: {
    current: vi.fn(),
    start: vi.fn(),
    answer: vi.fn(),
    submit: vi.fn(),
    returnToPsychologist: vi.fn(),
    loginForPsychologist: vi.fn(),
    launch: vi.fn(),
  },
  questionnaires: {
    detail: vi.fn(),
    review: vi.fn(),
    answers: vi.fn(),
    list: vi.fn(),
    catalog: vi.fn(),
    assign: vi.fn(),
    importVersion: vi.fn(),
    updateDraft: vi.fn(),
    saveManualDraft: vi.fn(),
    checkManualDraft: vi.fn(),
    manualDraft: vi.fn(),
    authoringOptions: vi.fn().mockResolvedValue({ enabled: true }),
  },
  testing: {
    listMethodics: vi.fn(),
    dossier: vi.fn(),
    listResults: vi.fn(),
    listInterviews: vi.fn(),
    listCertificates: vi.fn(),
    createCertificate: vi.fn(),
    getResult: vi.fn(),
    updateResult: vi.fn(),
    resultHistory: vi.fn(),
  },
  events: { list: vi.fn() },
  users: {
    get: vi.fn(),
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    archive: vi.fn(),
    respondentFilters: vi.fn(),
    staffAccess: vi.fn(),
  },
  login: vi.fn(),
}));
const question = (i) => ({
  id: String(i),
  text: `Синтетичне твердження ${i}`,
  options: [
    { value: "true", label: "Правильно" },
    { value: "false", label: "Неправильно" },
  ],
});
function attempt(count = 2) {
  return {
    id: "attempt",
    status: "in_progress",
    revision: 4,
    answered: 0,
    total: count,
    title: "ДЕМО опитувальник",
    content: {
      instructions: "Точна інструкція з джерела.",
      questions: Array.from({ length: count }, (_, i) => question(i + 1)),
    },
    answers: {},
  };
}
function memory(element, path = "/") {
  const router = createMemoryRouter([{ path: "*", element }], {
    initialEntries: [path],
  });
  return {
    ...render(
      <MantineProvider env="test">
        <RouterProvider router={router} />
      </MantineProvider>,
    ),
    router,
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  users.respondentFilters.mockResolvedValue({
    departments: [],
    psychologists: [],
  });
  users.staffAccess.mockResolvedValue([]);
  supervised.current.mockResolvedValue(attempt());
  users.get.mockResolvedValue({
    id: "person",
    last_name: "ДЕМО",
    first_name: "Респондент",
    username: "demo",
  });
  users.list.mockResolvedValue({ items: [], total: 0 });
  testing.listMethodics.mockResolvedValue([]);
  for (const fn of [
    testing.listResults,
    testing.listInterviews,
    testing.listCertificates,
    events.list,
  ])
    fn.mockResolvedValue({ items: [], total: 0 });
  questionnaires.catalog.mockResolvedValue([]);
  questionnaires.list.mockResolvedValue({ items: [], total: 0, page: 1 });
  workflow.attemptAssessment.mockResolvedValue(null);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Supervised respondent workflow", () => {
  it("uses the visible Raven series position as the answer group name and keeps global progress", async () => {
    const data = attempt(3);
    data.content.questions[0].block = "Серія A";
    data.content.questions[1].block = "Серія B";
    data.content.questions[2].block = "Серія B";
    data.answers = { 1: "true" };
    data.answered = 1;
    supervised.current.mockResolvedValue(data);
    memory(<SupervisedTestPage />);
    await screen.findByRole("group", { name: "Серія B · Запитання 1 із 2" });
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("1");
    expect(screen.getByRole("progressbar").getAttribute("aria-valuemax")).toBe("3");
  });
  it.each(["assigned", "in_progress"])("keeps a held %s handoff recoverable without content", async (status) => {
    const user = userEvent.setup();
    supervised.current.mockResolvedValue({ id: "held", status, total: 377, testing_paused: true });
    memory(<SupervisedTestPage />);
    await screen.findByRole("heading", { name: "Проходження призупинено" });
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("button", { name: "Почати тестування" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Для психолога" }));
    await screen.findByRole("button", { name: "Відкрити кабінет" });
    expect(supervised.start).not.toHaveBeenCalled();
  });
  it("names the final action before a respondent selects an answer", async () => {
    supervised.current.mockResolvedValue(attempt(1));
    memory(<SupervisedTestPage />);
    await screen.findByText("Оберіть відповідь, потім натисніть «Підтвердити й завершити». Пропускати запитання не можна.");
    expect(screen.getByRole("button", { name: "Підтвердити й завершити" }).disabled).toBe(true);
    expect(screen.getByRole("group", { name: "Запитання 1 із 1" })).toBeTruthy();
  });
  it("keeps selection provisional until Next, saves before advancing, and finishes without staff results", async () => {
    const user = userEvent.setup();
    supervised.answer
      .mockResolvedValueOnce({ revision: 5, answered: 1 })
      .mockResolvedValueOnce({ revision: 6, answered: 2 });
    supervised.submit.mockResolvedValue({
      id: "attempt",
      status: "scored",
      answered: 2,
      total: 2,
    });
    memory(<SupervisedTestPage />);
    await screen.findByRole("heading", { name: "Синтетичне твердження 1" });
    expect(screen.getByRole("button", { name: "Далі →" }).disabled).toBe(true);
    await user.click(screen.getByRole("radio", { name: "Правильно" }));
    await user.click(screen.getByRole("radio", { name: "Неправильно" }));
    expect(supervised.answer).not.toHaveBeenCalled();
    expect(
      screen.getByRole("heading", { name: "Синтетичне твердження 1" }),
    ).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Далі →" }));
    const second = await screen.findByRole("heading", { name: "Синтетичне твердження 2" });
    expect(document.activeElement).toBe(second);
    expect(second.getAttribute("aria-describedby")).toBe("test-question-position");
    expect(supervised.answer).toHaveBeenNthCalledWith(1, "1", {
      answer: "false",
      revision: 4,
    });
    expect(
      screen.getByRole("button", { name: "Запитання 1, відповідь збережена" })
        .disabled,
    ).toBe(true);
    expect(screen.queryByRole("button", { name: "← Попереднє" })).toBeNull();
    await user.click(screen.getByRole("radio", { name: "Правильно" }));
    expect(supervised.answer).toHaveBeenCalledTimes(1);
    await user.click(
      screen.getByRole("button", { name: "Підтвердити й завершити" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Завершити тестування?",
    });
    await user.click(within(dialog).getByRole("button", { name: "Повернутися" }));
    const finish = screen.getByRole("button", { name: "Завершити тестування", exact: true });
    expect(document.activeElement).toBe(finish);
    expect(supervised.submit).not.toHaveBeenCalled();
    await user.click(finish);
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Завершити", exact: true }),
    );
    await screen.findByRole("heading", { name: "Тестування завершено" });
    expect(supervised.submit).toHaveBeenCalledWith({ revision: 6 });
    expect(screen.queryByText("Мої тестування")).toBeNull();
    expect(screen.queryByRole("button", { name: /Вийти/ })).toBeNull();
    expect(screen.queryByText(/T-бал/)).toBeNull();
  });
  it("keeps a failed confirmation pending and retries the same revision", async () => {
    const user = userEvent.setup();
    let response;
    supervised.answer
      .mockRejectedValueOnce(new Error("Немає зв’язку"))
      .mockImplementationOnce(() => new Promise((resolve) => { response = resolve; }));
    memory(<SupervisedTestPage />);
    await screen.findByRole("heading", { name: "Синтетичне твердження 1" });
    await user.click(screen.getByRole("radio", { name: "Правильно" }));
    await user.click(screen.getByRole("button", { name: "Далі →" }));
    const retry = await screen.findByRole("button", { name: "Повторити збереження" });
    expect(document.activeElement).toBe(retry);
    expect(screen.queryByRole("button", { name: "Далі →" })).toBeNull();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("0");
    expect(
      screen.getByRole("radio", { name: "Неправильно" }).matches(":disabled"),
    ).toBe(true);
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Зберігаємо…" }).disabled).toBe(true);
    await user.keyboard("{Enter}");
    expect(supervised.answer).toHaveBeenCalledTimes(2);
    response({ revision: 5, answered: 1 });
    await screen.findByRole("heading", { name: "Синтетичне твердження 2" });
    expect(supervised.answer).toHaveBeenNthCalledWith(2, "1", {
      answer: "true",
      revision: 4,
    });
  });
  it("refreshes a conflicting revision without overwriting a response confirmed in another tab", async () => {
    const user = userEvent.setup();
    supervised.current.mockResolvedValueOnce(attempt()).mockResolvedValue({
      ...attempt(),
      revision: 9,
      answered: 1,
      answers: { 1: "false" },
    });
    supervised.answer
      .mockRejectedValueOnce(
        Object.assign(new Error("Конфлікт"), { status: 409 }),
      )
      .mockResolvedValueOnce({ revision: 10, answered: 2 });
    memory(<SupervisedTestPage />);
    await screen.findByRole("heading", { name: "Синтетичне твердження 1" });
    await user.click(screen.getByRole("radio", { name: "Правильно" }));
    await user.click(screen.getByRole("button", { name: "Далі →" }));
    const warning = await screen.findByRole("alert");
    expect(warning.textContent).toMatch(/Показано збережені відповіді/);
    expect(document.activeElement).toBe(warning);
    expect(warning.previousElementSibling.querySelector("#test-question-position").textContent).toBe("Запитання 2 із 2");
    expect(
      screen.getByRole("heading", { name: "Синтетичне твердження 2" }),
    ).toBeTruthy();
    await user.click(screen.getByRole("radio", { name: "Правильно" }));
    await user.click(
      screen.getByRole("button", { name: "Підтвердити й завершити" }),
    );
    await screen.findByRole("dialog");
    expect(supervised.answer).toHaveBeenNthCalledWith(2, "2", {
      answer: "true",
      revision: 9,
    });
  });
  it("recognizes the same answer after a conflict without saving it again", async () => {
    const user = userEvent.setup();
    supervised.current.mockResolvedValueOnce(attempt()).mockResolvedValue({
      ...attempt(), revision: 5, answered: 1, answers: { 1: "true" },
    });
    supervised.answer.mockRejectedValueOnce(
      Object.assign(new Error("Конфлікт"), { status: 409 }),
    );
    memory(<SupervisedTestPage />);
    await user.click(await screen.findByRole("radio", { name: "Правильно" }));
    await user.click(screen.getByRole("button", { name: "Далі →" }));
    await screen.findByRole("heading", { name: "Синтетичне твердження 2" });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(supervised.answer).toHaveBeenCalledTimes(1);
  });
  it.each([undefined, 503])("retries final submission after an uncertain status %s without another confirmation", async (status) => {
    const user = userEvent.setup();
    supervised.answer.mockResolvedValue({ revision: 6, answered: 2 });
    supervised.current.mockResolvedValue({
      ...attempt(), revision: 5, answered: 1, answers: { 1: "true" },
    });
    supervised.submit.mockRejectedValueOnce(Object.assign(new Error("Збій"), { status }))
      .mockResolvedValueOnce({ id: "attempt", status: "scored", answered: 2, total: 2 });
    memory(<SupervisedTestPage />);
    await user.click(await screen.findByRole("radio", { name: "Правильно" }));
    await user.click(screen.getByRole("button", { name: "Підтвердити й завершити" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Завершити", exact: true }));
    const retry = await screen.findByRole("button", { name: "Повторити завершення" });
    expect(document.activeElement).toBe(retry);
    expect(retry.getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.keyboard("{Enter}");
    await screen.findByRole("heading", { name: "Тестування завершено" });
    expect(supervised.answer).toHaveBeenCalledTimes(1);
    expect(supervised.submit.mock.calls).toEqual([[{ revision: 6 }], [{ revision: 6 }]]);
  });
  it("resumes 377 questions at the first unanswered item and prevents skipping through the navigator", async () => {
    const user = userEvent.setup(),
      data = attempt(377);
    data.answers = Object.fromEntries(
      Array.from({ length: 72 }, (_, i) => [String(i + 1), "true"]),
    );
    data.answered = 72;
    supervised.current.mockResolvedValue(data);
    supervised.answer.mockResolvedValue({ revision: 5, answered: 73 });
    memory(<SupervisedTestPage />);
    await screen.findByRole("heading", { name: "Синтетичне твердження 73" });
    expect(screen.getByRole("combobox", { name: "Запитання" }).disabled).toBe(
      true,
    );
    expect(
      screen.getByRole("button", { name: "Запитання 74, без відповіді" })
        .disabled,
    ).toBe(true);
    expect(
      screen.getByRole("button", { name: "Запитання 72, відповідь збережена" })
        .disabled,
    ).toBe(true);
    expect(screen.getByRole("button", { name: "Далі →" }).disabled).toBe(true);
    await user.click(screen.getByRole("radio", { name: "Неправильно" }));
    expect(supervised.answer).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Далі →" }));
    await screen.findByRole("heading", { name: "Синтетичне твердження 74" });
    expect(supervised.answer).toHaveBeenCalledWith("73", {
      answer: "false",
      revision: 4,
    });
    expect(screen.queryByText("Автоматичний перехід")).toBeNull();
  });
  it("allows review edits only for a methodic with explicit source permission after all items are answered", async () => {
    const user = userEvent.setup(),
      data = attempt();
    data.answers = { 1: "true", 2: "false" };
    data.answered = 2;
    data.content.allow_answer_edit = true;
    data.content.answer_edit_source =
      "Synthetic source explicitly permits changes before final submit";
    supervised.current.mockResolvedValue(data);
    supervised.answer.mockResolvedValue({ revision: 5, answered: 2 });
    memory(<SupervisedTestPage />);
    await screen.findByRole("heading", { name: "Синтетичне твердження 1" });
    expect(screen.getByRole("button", { name: "Завершити тестування", exact: true })).toBeTruthy();
    await user.click(screen.getByRole("radio", { name: "Неправильно" }));
    expect(supervised.answer).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Далі →" }));
    await screen.findByRole("heading", { name: "Синтетичне твердження 2" });
    expect(screen.getByRole("button", { name: "Завершити тестування", exact: true })).toBeTruthy();
    expect(supervised.answer).toHaveBeenCalledWith("1", {
      answer: "false",
      revision: 4,
    });
    await user.click(
      screen.getByRole("button", { name: "Запитання 1, відповідь збережена" }),
    );
    expect(screen.getByRole("radio", { name: "Неправильно" }).checked).toBe(
      true,
    );
  });
  it("does not leave the respondent surface when the psychologist password is rejected", async () => {
    const user = userEvent.setup();
    supervised.returnToPsychologist.mockRejectedValue(
      new Error("Неправильний пароль психолога"),
    );
    memory(<SupervisedTestPage />);
    await screen.findByRole("heading", { name: "Синтетичне твердження 1" });
    await user.click(screen.getByRole("button", { name: "Для психолога" }));
    await user.type(
      screen.getByLabelText("Пароль психолога"),
      "synthetic-invalid-value",
    );
    await user.click(screen.getByRole("button", { name: "Відкрити кабінет" }));
    await screen.findByText("Неправильний пароль психолога");
    expect(supervised.returnToPsychologist).toHaveBeenCalledWith(
      "synthetic-invalid-value",
    );
  });
});

it("assigns an exact edition and required norm group to the person selected in the dossier", async () => {
  const user = userEvent.setup();
  questionnaires.catalog.mockResolvedValue([
    {
      id: "version",
      title: "МБДО",
      version: "edition-2",
      total: 377,
      status: "published",
      warnings: ["Потрібна методична перевірка"],
      norm_groups: { male: "Чоловіча таблиця норм" },
    },
  ]);
  questionnaires.assign.mockResolvedValue({ id: "new-attempt" });
  const router = createMemoryRouter(
    [
      {
        path: "/questionnaires",
        element: (
          <QuestionnairesPage
            currentUser={{ role: "psychologist" }}
            respondentId="person"
            autoNew="1"
          />
        ),
      },
      { path: "/questionnaires/:id", element: <p>Призначення відкрито</p> },
    ],
    { initialEntries: ["/questionnaires?respondent=person&new=1"] },
  );
  render(<RouterProvider router={router} />);
  await screen.findByRole("option", { name: /МБДО/ });
  await user.selectOptions(
    screen.getByLabelText("Методика та редакція"),
    "version",
  );
  await user.selectOptions(
    screen.getByLabelText("Таблиця норм за методикою"),
    "male",
  );
  await user.click(
    screen.getByRole("button", { name: "Призначити та відкрити" }),
  );
  await screen.findByText("Призначення відкрито");
  expect(questionnaires.assign).toHaveBeenCalledWith(
    expect.objectContaining({
      respondent_id: "person",
      version_id: "version",
      norm_group: "male",
      activity_type: "ppv",
      request_id: expect.any(String),
    }),
  );
});

it("creates a draft edition preserving exact answer labels and zero weights", async () => {
  const user = userEvent.setup(),
    saved = vi.fn();
  questionnaires.importVersion.mockResolvedValue({ id: "draft" });
  memory(
    <QuestionnaireEditor
      methodics={[{ id: "methodic", name: "ДЕМО методика" }]}
      onSaved={saved}
      onClose={vi.fn()}
    />,
  );
  await user.selectOptions(
    screen.getByLabelText("Методика з каталогу"),
    "methodic",
  );
  await user.type(
    screen.getByLabelText("Назва для респондента"),
    "ДЕМО перевірка",
  );
  await user.type(
    screen.getByLabelText("Джерело та автор редакції"),
    "Синтетичний контрольний приклад",
  );
  await user.type(
    screen.getByLabelText("Інструкція для респондента"),
    "Оберіть один варіант.",
  );
  await user.click(screen.getByRole("button", { name: "Запитання (1)" }));
  await user.type(
    screen.getByLabelText("Текст запитання 1"),
    "Контрольне твердження",
  );
  await user.clear(screen.getByLabelText("Варіант 1"));
  await user.type(screen.getByLabelText("Варіант 1"), "Правильно");
  await user.clear(screen.getByLabelText("Варіант 2"));
  await user.type(screen.getByLabelText("Варіант 2"), "Неправильно");
  await user.click(screen.getByRole("button", { name: "Шкали (1)" }));
  const weight = screen.getByRole("spinbutton", {
    name: "Вага: запитання 1, Правильно",
  });
  await user.clear(weight);
  await user.type(weight, "2");
  await user.click(screen.getByRole("button", { name: "Зберегти чернетку" }));
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
  const payload = questionnaires.importVersion.mock.calls[0][0],
    qid = payload.content.questions[0].id;
  expect(payload.scoring.scales[0].weights[qid]).toEqual({ yes: 2, no: 0 });
  expect(payload.content.questions[0].options.map((o) => o.label)).toEqual([
    "Правильно",
    "Неправильно",
  ]);
  expect(payload.scoring.engine).toBe("weighted_sum_v1");
});

const result = {
  id: "attempt",
  status: "scored",
  revision: 7,
  title: "ДЕМО",
  version: "2",
  respondent_id: "person",
  respondent_name: "ДЕМО Респондент",
  assigned_by_name: "ДЕМО Психолог",
  answered: 2,
  total: 2,
  activity_type: "ppv",
  source: "Synthetic source",
  started_at: "2026-11-16T08:00:00Z",
  submitted_at: "2026-11-16T08:00:35Z",
  conclusion: "",
  observations: "",
  warnings: [],
  calculation: { validity: "not_evaluated", warnings: [] },
  report: {
    kind: "raw_scores",
    scales: [{ id: "sum", label: "Контрольна шкала", raw: 0, t: null }],
  },
};
it("keeps list and calendar origins while leaving an opened screening drawer to the verified source", () => {
  const drawer = { reopenEvent: { id: "screening", testPerson: "person" } };
  expect(handoffOrigin({ returnTo: "/", returnState: drawer })).toEqual({});
  expect(handoffOrigin({ returnTo: "/planning?activity=screening", returnState: drawer })).toEqual({});
  expect(handoffOrigin({ returnTo: "/?queue_view=assigned" })).toEqual({ staff_return: "/?queue_view=assigned" });
  expect(handoffOrigin({ returnTo: "/questionnaires?attempt_q=demo" })).toEqual({
    staff_return: "/questionnaires?attempt_q=demo",
  });
});

it("hands over a member of an assessment with its parent's calendar origin", async () => {
  const user = userEvent.setup();
  questionnaires.detail.mockResolvedValue({
    ...result, status: "assigned", calculation: null, care_visit_id: "visit",
  });
  workflow.attemptAssessment.mockResolvedValue({ id: "set", next_attempt_id: "attempt" });
  supervised.launch.mockResolvedValueOnce(undefined);
  const planningView = { cursor: "2026-12-22", search: "Демо" };
  const router = createMemoryRouter(
    [{ path: "/questionnaires/:id", element: <AttemptResultPage /> }],
    { initialEntries: [{
      pathname: "/questionnaires/attempt",
      state: {
        returnTo: "/assessments/set",
        returnState: {
          returnTo: "/care/visits/visit",
          returnState: {
            fromEvent: true, returnTo: "/planning?activity=aid", returnState: { planningView },
          },
        },
      },
    }] },
  );
  render(<RouterProvider router={router} />);
  await user.click(await screen.findByRole("button", { name: "Передати екран респонденту" }));
  await user.click(screen.getByRole("button", { name: "Передати екран", exact: true }));
  expect(supervised.launch).toHaveBeenCalledWith("attempt", {
    calendar_return: "/planning?activity=aid", planning_view: planningView,
  });
});

it("rechecks the active method after a handoff conflict and preserves the filtered origin", async () => {
  const user = userEvent.setup();
  const origin = "/questionnaires?attempt_status=assigned&attempt_q=ДЕМО";
  questionnaires.detail.mockResolvedValue({ ...result, status: "assigned", calculation: null });
  const assessment = {
    id: "set", name: "Навчальний набір", total: 2,
    items: [{ id: "first" }, { id: "attempt" }],
  };
  workflow.attemptAssessment
    .mockResolvedValueOnce({ ...assessment, next_attempt_id: "attempt" })
    .mockResolvedValueOnce({ ...assessment, next_attempt_id: "first" });
  supervised.launch.mockRejectedValueOnce(Object.assign(new Error("Продовжіть поточну методику набору"), { status: 409 }));
  const router = createMemoryRouter(
    [
      { path: "/questionnaires/:id", element: <AttemptResultPage /> },
      { path: "/assessments/:id", element: <p>Поточна методика набору</p> },
    ],
    { initialEntries: [{ pathname: "/questionnaires/attempt", state: { returnTo: origin } }] },
  );
  render(<RouterProvider router={router} />);
  await user.click(await screen.findByRole("button", { name: "Передати екран респонденту" }));
  await user.click(screen.getByRole("button", { name: "Передати екран", exact: true }));
  const open = await screen.findByRole("button", { name: "Відкрити набір", exact: true });
  expect(screen.queryByRole("button", { name: "Передати екран респонденту" })).toBeNull();
  expect(questionnaires.detail).toHaveBeenCalledTimes(2);
  expect(workflow.attemptAssessment).toHaveBeenCalledTimes(2);
  await user.click(open);
  expect(router.state.location.pathname).toBe("/assessments/set");
  expect(router.state.location.state.returnTo).toBe(origin);
});
it.each([
  ["/questionnaires?attempt_status=scored", "Повернутися"],
  [null, "До прийому"],
])("returns a linked result to %s or its visit", async (origin, label) => {
  const user = userEvent.setup();
  const onOpenEvent = vi.fn();
  const returnState = origin ? { returnTo: "/respondents?q=Демо" } : null;
  questionnaires.detail.mockResolvedValue({
    ...result,
    event_id: "visit",
    care_visit_id: "visit",
  });
  const router = createMemoryRouter(
    [
      {
        path: "/questionnaires/:id",
        element: <AttemptResultPage onOpenEvent={onOpenEvent} />,
      },
      { path: "/questionnaires", element: <p>Список призначень</p> },
      { path: "/care/visits/:id", element: <p>Запис прийому</p> },
    ],
    {
      initialEntries: [
        {
          pathname: "/questionnaires/attempt",
          state: { returnTo: origin, returnState },
        },
      ],
    },
  );
  render(<RouterProvider router={router} />);
  await screen.findByRole("heading", { name: "Результат тестування" });
  await user.click(screen.getByRole("button", { name: label }));
  expect(router.state.location.pathname + router.state.location.search).toBe(
    origin || "/care/visits/visit",
  );
  expect(router.state.location.state).toEqual(returnState);
  expect(onOpenEvent).not.toHaveBeenCalled();
});

it("blocks losing an unsaved conclusion, then saves it with its revision", async () => {
  const user = userEvent.setup();
  questionnaires.detail.mockResolvedValue(result);
  questionnaires.review.mockImplementation(async (_, body) => ({
    ...result,
    ...body,
    revision: 8,
  }));
  const router = createMemoryRouter(
    [
      { path: "/questionnaires/:id", element: <AttemptResultPage /> },
      { path: "/questionnaires", element: <p>Список призначень</p> },
    ],
    { initialEntries: ["/questionnaires/attempt"] },
  );
  render(<RouterProvider router={router} />);
  await screen.findByRole("heading", { name: "Результат тестування" });
  expect(screen.getByRole("cell", { name: "0" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Висновки" }));
  await user.type(
    screen.getByLabelText(/^Висновок психолога/),
    "Синтетична оцінка",
  );
  await user.click(screen.getByRole("button", { name: "До призначень" }));
  await screen.findByRole("dialog", { name: "Є незбережені зміни" });
  await user.click(
    screen.getByRole("button", { name: "Продовжити редагування" }),
  );
  expect(screen.getByLabelText(/^Висновок психолога/).value).toBe(
    "Синтетична оцінка",
  );
  await user.click(screen.getByRole("button", { name: "Зберегти оцінку" }));
  await screen.findByText("Спостереження та висновок збережено.");
  expect(questionnaires.review).toHaveBeenCalledWith("attempt", {
    revision: 7,
    conclusion: "Синтетична оцінка",
    observations: null,
  });
  await user.click(screen.getByRole("button", { name: "До призначень" }));
  await screen.findByText("Список призначень");
});

it("shows the crossed eye while the password is hidden and preserves the input when toggled", async () => {
  const user = userEvent.setup();
  render(<LoginPage onLogin={vi.fn()} />);
  const input = screen.getByLabelText("Пароль");
  await user.type(input, "synthetic-password");
  const toggle = screen.getByRole("button", { name: "Показати пароль" });
  expect(input.type).toBe("password");
  expect(toggle.getAttribute("aria-pressed")).toBe("false");
  expect(toggle.querySelector('path[d="M3 3 21 21"]')).toBeTruthy();
  toggle.focus();
  await user.keyboard("{Enter}");
  expect(input.type).toBe("text");
  expect(input.value).toBe("synthetic-password");
  expect(toggle.getAttribute("aria-label")).toBe("Приховати пароль");
  expect(toggle.getAttribute("aria-pressed")).toBe("true");
  expect(toggle.querySelector('path[d="M3 3 21 21"]')).toBeNull();
  await user.keyboard(" ");
  expect(input.type).toBe("password");
  expect(input.value).toBe("synthetic-password");
  expect(toggle.getAttribute("aria-label")).toBe("Показати пароль");
  expect(toggle.querySelector('path[d="M3 3 21 21"]')).toBeTruthy();
  expect(login).not.toHaveBeenCalled();
});

it("keeps login usable after server errors and awaits the account check", async () => {
  const user = userEvent.setup(),
    onLogin = vi
      .fn()
      .mockRejectedValue(new Error("Кабінет доступний психологу"));
  login.mockRejectedValue(new Error("Невірний логін або пароль"));
  render(<LoginPage onLogin={onLogin} />);
  await user.type(screen.getByLabelText("Логін"), "synthetic-user");
  await user.type(screen.getByLabelText("Пароль"), "synthetic-password");
  for (let i = 0; i < 3; i++) {
    await user.click(screen.getByRole("button", { name: "Увійти" }));
    await screen.findByRole("alert");
  }
  expect(screen.getByRole("button", { name: "Увійти" }).disabled).toBe(false);
  expect(screen.queryByText(/тимчасово заблоковано/)).toBeNull();
  login.mockResolvedValue({});
  await user.click(screen.getByRole("button", { name: "Увійти" }));
  await screen.findByText("Кабінет доступний психологу");
  expect(screen.getByRole("button", { name: "Увійти" }).disabled).toBe(false);
});

it("edits the current draft using its checksum instead of silently creating another edition", async () => {
  const user = userEvent.setup(),
    saved = vi.fn();
  const definition = {
    methodic_id: "methodic",
    code: "demo",
    version: "2",
    title: "Синтетична чернетка",
    source: "Synthetic source",
    warnings: [],
    content: attempt().content,
    scoring: {
      engine: "weighted_sum_v1",
      scales: [
        {
          id: "sum",
          label: "Сума",
          weights: { 1: { true: 0, false: 1 }, 2: { true: 0, false: 1 } },
        },
      ],
    },
  };
  questionnaires.updateDraft.mockResolvedValue({ id: "draft" });
  memory(
    <QuestionnaireEditor
      methodics={[{ id: "methodic", name: "ДЕМО" }]}
      definition={definition}
      versionId="draft"
      checksum={"a".repeat(64)}
      onSaved={saved}
      onClose={vi.fn()}
    />,
  );
  expect(screen.getByLabelText("Редакція").value).toBe("2");
  await user.clear(screen.getByLabelText("Назва для респондента"));
  await user.type(
    screen.getByLabelText("Назва для респондента"),
    "Виправлена синтетична чернетка",
  );
  await user.click(screen.getByRole("button", { name: "Зберегти чернетку" }));
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
  expect(questionnaires.importVersion).not.toHaveBeenCalled();
  expect(questionnaires.updateDraft).toHaveBeenCalledWith(
    "draft",
    expect.objectContaining({
      version: "2",
      expected_checksum: "a".repeat(64),
      title: "Виправлена синтетична чернетка",
    }),
  );
});

it("keeps validity warnings and saved review in the print report, and stops export if answers cannot load", async () => {
  const user = userEvent.setup();
  const print = vi.spyOn(window, "print").mockImplementation(() => {});
  questionnaires.detail.mockResolvedValue({
    ...result,
    conclusion: "Збережений висновок",
    calculation: {
      validity: "indeterminate",
      warnings: ["ДЕМО методичне зауваження"],
    },
  });
  questionnaires.answers
    .mockRejectedValueOnce(new Error("Немає доступу"))
    .mockResolvedValueOnce({
      timing_available: false,
      items: [
        { question_id: "1", text: "Синтетичне запитання", label: "Правильно" },
      ],
    });
  const router = createMemoryRouter(
    [{ path: "/questionnaires/:id", element: <AttemptResultPage /> }],
    { initialEntries: ["/questionnaires/attempt"] },
  );
  render(<RouterProvider router={router} />);
  await screen.findByRole("heading", { name: "Результат тестування" });
  await user.click(screen.getByRole("button", { name: "Висновки" }));
  await user.type(
    screen.getByLabelText(/^Висновок психолога/),
    " — незбережене доповнення",
  );
  await user.click(screen.getByRole("button", { name: "Друк / PDF" }));
  expect(
    screen.getByRole("checkbox", { name: "Додати відповіді на запитання" })
      .checked,
  ).toBe(false);
  await user.click(
    screen.getByRole("checkbox", { name: "Додати відповіді на запитання" }),
  );
  await user.click(screen.getByRole("button", { name: "Відкрити друк" }));
  await screen.findByText("Немає доступу");
  expect(print).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Відкрити друк" }));
  await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
  const printable = [...document.querySelectorAll(".qr-export-only")]
    .map((el) => el.textContent)
    .join(" ");
  expect(printable).toContain("Збережений висновок");
  expect(printable).not.toContain("незбережене доповнення");
  expect(screen.getByText("ДЕМО методичне зауваження")).toBeTruthy();
  expect(screen.getByText("Недостатньо даних для оцінки достовірності")).toBeTruthy();
  expect(questionnaires.answers).toHaveBeenCalledTimes(2);
});

it("stores inclusive raw-score conclusion rules with a separate scoring engine", async () => {
  const user = userEvent.setup(),
    saved = vi.fn();
  const definition = {
    methodic_id: "methodic",
    code: "rules",
    version: "1",
    title: "Синтетичні правила",
    source: "Synthetic source",
    warnings: [],
    content: attempt().content,
    scoring: {
      engine: "weighted_sum_v1",
      scales: [
        {
          id: "sum",
          label: "Сума",
          weights: { 1: { true: 0, false: 1 }, 2: { true: 0, false: 1 } },
        },
      ],
    },
  };
  questionnaires.updateDraft.mockResolvedValue({ id: "draft" });
  memory(
    <QuestionnaireEditor
      methodics={[{ id: "methodic", name: "ДЕМО" }]}
      definition={definition}
      versionId="draft"
      checksum={"a".repeat(64)}
      onSaved={saved}
      onClose={vi.fn()}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Висновки (0)" }));
  await user.click(
    screen.getByRole("button", { name: "Додати автоматизований висновок" }),
  );
  await user.type(
    screen.getByLabelText("Назва автоматизованого висновку"),
    "Синтетичний нуль",
  );
  await user.type(
    screen.getByLabelText("Текст за джерелом методики"),
    "Контрольний текст для нульового бала",
  );
  await user.type(screen.getByLabelText("Від (включно)"), "0");
  await user.type(screen.getByLabelText("До (включно)"), "0");
  await user.click(screen.getByRole("button", { name: "Зберегти чернетку" }));
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
  const payload = questionnaires.updateDraft.mock.calls[0][1];
  expect(payload.scoring.engine).toBe("weighted_sum_v2");
  expect(payload.scoring.conclusions[0]).toEqual(
    expect.objectContaining({
      mode: "all",
      conditions: [{ scale_id: "sum", min: 0, max: 0 }],
    }),
  );
});

it("retries a single respondent registration with the same request ID and preserved profile", async () => {
  const user = userEvent.setup(),
    open = vi.fn();
  users.create
    .mockRejectedValueOnce(new Error("Контрольна помилка зв’язку"))
    .mockResolvedValueOnce({ id: "created-person" });
  memory(<RespondentsPage onOpenDossier={open} />);
  await user.click(screen.getByRole("button", { name: "Додати респондента" }));
  expect(screen.queryByLabelText("Логін")).toBeNull();
  expect(screen.queryByLabelText("Пароль")).toBeNull();
  await user.type(screen.getByLabelText("Прізвище"), "ДЕМО");
  await user.type(screen.getByLabelText("Ім'я"), "Перевірка");
  await user.click(
    screen.getByRole("button", { name: "Створити й відкрити досьє" }),
  );
  await screen.findByText("Контрольна помилка зв’язку");
  expect(screen.getByLabelText("Прізвище").value).toBe("ДЕМО");
  await user.click(
    screen.getByRole("button", { name: "Створити й відкрити досьє" }),
  );
  await waitFor(() => expect(open).toHaveBeenCalledWith("created-person"));
  expect(users.create).toHaveBeenCalledTimes(2);
  expect(users.update).not.toHaveBeenCalled();
  expect(users.create.mock.calls[1][0]).toEqual(users.create.mock.calls[0][0]);
  expect(users.create.mock.calls[0][0]).toMatchObject({
    role: "respondent",
    registration: { profile: { last_name: "ДЕМО", first_name: "Перевірка" } },
  });
});

it("requires a psychologist to explicitly select the PПВ verdict", async () => {
  const user = userEvent.setup();
  memory(
    <PpvCertificateForm
      initialRespondentId="person"
      currentUser={{ id: "psychologist", role: "psychologist" }}
      onClose={vi.fn()}
      onSaved={vi.fn()}
    />,
  );
  const verdict = await screen.findByLabelText(
    /Висновок про професійно-психологічну придатність/,
  );
  expect(verdict.value).toBe("");
  await user.click(
    screen.getByRole("button", { name: "Зберегти", exact: true }),
  );
  await screen.findByText("Оберіть висновок");
  expect(testing.createCertificate).not.toHaveBeenCalled();
});

it("keeps an event selected on a later page while browsing other records for a certificate", async () => {
  const user = userEvent.setup();
  const eventRows = Array.from({ length: 23 }, (_, index) => ({
    id: `event-${index}`, content: `Захід ${index}`, date: "2025-01-03",
  }));
  events.list.mockImplementation(async ({ page, page_size }) => ({
    items: eventRows.slice((page - 1) * page_size, page * page_size),
    total: eventRows.length,
  }));
  memory(<PpvCertificateForm initialRespondentId="person" currentUser={{ role: "psychologist" }} />);
  const pages = await screen.findByRole("navigation", { name: "Сторінки · Захід" });
  const select = screen.getByRole("combobox", { name: "Захід" });
  await user.click(within(pages).getByRole("button", { name: "Далі" }));
  await within(select).findByRole("option", { name: /Захід 22$/ });
  await user.selectOptions(select, "event-22");
  await user.click(within(pages).getByRole("button", { name: "Назад" }));
  await within(select).findByRole("option", { name: /Захід 0$/ });
  expect(select.value).toBe("event-22");
});

it("keeps a certificate when respondent change is cancelled and clears it after confirmation", async () => {
  const user = userEvent.setup();
  memory(<PpvCertificateForm initialRespondentId="person" currentUser={{ role: "psychologist" }} />);
  const recommendation = await screen.findByPlaceholderText(/Рекомендації керівникам/);
  await user.type(recommendation, "Перший запис");
  await user.click(await screen.findByRole("button", { name: "Змінити", exact: true }));
  await user.click(within(screen.getByRole("dialog", { name: "Змінити респондента?" })).getByText("Скасувати"));
  expect(recommendation.value).toBe("Перший запис");
  await user.click(screen.getByRole("button", { name: "Змінити", exact: true }));
  await user.click(within(screen.getByRole("dialog", { name: "Змінити респондента?" })).getByText("Змінити респондента"));
  expect(screen.getByPlaceholderText(/Рекомендації керівникам/).value).toBe("");
  expect(screen.getByPlaceholderText(/Знайти людину/)).toBe(document.activeElement);
});

it.each([401, 403, 410])("allows psychologist recovery after an answer is rejected with %s", async (status) => {
  const user = userEvent.setup();
  supervised.answer.mockRejectedValue(
    Object.assign(new Error("Сеанс завершився"), { status }),
  );
  memory(<SupervisedTestPage />);
  await screen.findByRole("heading", { name: "Синтетичне твердження 1" });
  await user.click(screen.getByRole("radio", { name: "Правильно" }));
  await user.click(screen.getByRole("button", { name: "Далі →" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toBe("Сеанс потребує відновлення. Запросіть психолога.");
  expect(document.activeElement).toBe(alert);
  expect(screen.getByRole("button", { name: "Далі →" }).disabled).toBe(true);
  expect(screen.getByRole("radio", { name: "Неправильно" }).matches(":disabled")).toBe(true);
  await user.keyboard("{Enter}");
  expect(supervised.answer).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "Для психолога" }).disabled).toBe(
    false,
  );
  await user.click(screen.getByRole("button", { name: "Для психолога" }));
  expect(
    screen.getByRole("dialog", { name: "Повернення до кабінету" }),
  ).toBeTruthy();
});

function longDefinition(count = 51) {
  return {
    methodic_id: "methodic",
    code: "data-review",
    version: "1",
    title: "ДЕМО довга методика",
    source: "Synthetic source",
    content: {
      instructions: "Synthetic instructions",
      questions: Array.from({ length: count }, (_, i) => question(i + 1)),
    },
    scoring: {
      engine: "weighted_sum_v1",
      scales: [
        {
          id: "total",
          label: "Сума",
          weights: { 1: { true: 5 }, 51: { false: -3 } },
        },
      ],
    },
    warnings: [],
  };
}
it("paginates the long editor and preserves questions and weights on other pages", async () => {
  const user = userEvent.setup();
  questionnaires.updateDraft.mockResolvedValue({});
  memory(
    <QuestionnaireEditor
      methodics={[{ id: "methodic", name: "ДЕМО" }]}
      definition={longDefinition()}
      versionId="version"
      checksum={"a".repeat(64)}
      onClose={() => {}}
      onSaved={() => {}}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Запитання (51)" }));
  expect(screen.getAllByRole("textbox").length).toBe(60);
  expect(screen.queryByLabelText("Текст запитання 51")).toBeNull();
  await user.selectOptions(screen.getByLabelText("Діапазон запитань"), "2");
  expect(screen.getByLabelText("Текст запитання 51").value).toBe(
    "Синтетичне твердження 51",
  );
  await user.click(screen.getByRole("button", { name: "Шкали (1)" }));
  const weight = screen.getByRole("spinbutton", {
    name: "Вага: запитання 51, Неправильно",
  });
  await user.clear(weight);
  await user.type(weight, "-2");
  await user.click(screen.getByRole("button", { name: "Зберегти чернетку" }));
  await waitFor(() =>
    expect(questionnaires.updateDraft).toHaveBeenCalledTimes(1),
  );
  const payload = questionnaires.updateDraft.mock.calls[0][1];
  expect(payload.content.questions.map((q) => q.id)).toEqual(
    Array.from({ length: 51 }, (_, i) => String(i + 1)),
  );
  expect(payload.scoring.scales[0].weights["1"].true).toBe(5);
  expect(payload.scoring.scales[0].weights["51"].false).toBe(-2);
});
it("opens the page with an incomplete question when validating a long methodic", async () => {
  const user = userEvent.setup(),
    definition = longDefinition();
  definition.content.questions[50].text = "";
  memory(
    <QuestionnaireEditor
      methodics={[{ id: "methodic", name: "ДЕМО" }]}
      definition={definition}
      onClose={() => {}}
      onSaved={() => {}}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Зберегти чернетку" }));
  expect(screen.getByLabelText("Текст запитання 51").value).toBe("");
  expect(screen.getByRole("alert").textContent).toContain("51");
  expect(questionnaires.importVersion).not.toHaveBeenCalled();
});

for (const mode of ["archived", "removed-scales"])
  it(`preserves zero, negative, and legacy manual result values with ${mode}`, async () => {
    const user = userEvent.setup();
    const methodic = {
      id: "methodic",
      name: "Архівна методика",
      category: "custom",
      scales: mode === "archived" ? ["Нуль"] : [],
      is_active: mode !== "archived",
    };
    const scores = { Нуль: "0", "Стара шкала": "-2", Опис: "Вихідний текст" };
    testing.listMethodics.mockResolvedValue(
      mode === "archived" ? [] : [methodic],
    );
    testing.getResult.mockResolvedValue({
      id: "legacy",
      respondent: { id: "person" },
      psychologist: { id: "psychologist" },
      methodic,
      test_date: "2020-01-02",
      activity_type: "ppv",
      event_id: null,
      scale_results: scores,
      is_valid: false,
      notes: "Початкові спостереження",
    });
    testing.resultHistory.mockResolvedValue([]);
    testing.updateResult.mockResolvedValue({});
    render(
      <TestResultForm
        resultId="legacy"
        currentUser={{ id: "psychologist", role: "psychologist" }}
        onClose={() => {}}
        onSaved={() => {}}
      />,
    );
    await screen.findByDisplayValue("Вихідний текст");
    expect(screen.getByDisplayValue("0")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Зберегти" }));
    await waitFor(() => expect(testing.updateResult).toHaveBeenCalledTimes(1));
    expect(testing.updateResult.mock.calls[0]).toEqual([
      "legacy",
      expect.objectContaining({
        test_date: "2020-01-02",
        notes: "Початкові спостереження",
      }),
    ]);
    expect(testing.updateResult.mock.calls[0][1]).not.toHaveProperty("scale_results");
    expect(testing.updateResult.mock.calls[0][1]).not.toHaveProperty("is_valid");
  });
it("requires explicit confirmation before replacing a manual result's methodic and clearing values", async () => {
  const user = userEvent.setup();
  const methodics = [
    { id: "old", name: "Перша", category: "custom", scales: ["Показник"] },
    { id: "new", name: "Інша", category: "custom", scales: null },
  ];
  testing.listMethodics.mockResolvedValue(methodics);
  testing.getResult.mockResolvedValue({
    respondent: { id: "person" },
    psychologist: { id: "psychologist" },
    methodic: methodics[0],
    test_date: "2020-01-02",
    scale_results: { Показник: "0" },
    is_valid: true,
  });
  testing.resultHistory.mockResolvedValue([]);
  render(
    <TestResultForm
      resultId="legacy"
      currentUser={{ id: "psychologist", role: "psychologist" }}
      onClose={() => {}}
      onSaved={() => {}}
    />,
  );
  await screen.findByDisplayValue("0");
  const select = screen.getByRole("combobox", { name: /Методика/ });
  await user.selectOptions(select, "new");
  const dialog = screen.getByRole("dialog", { name: "Змінити методику?" });
  expect(dialog).toBeTruthy();
  await user.click(
    within(dialog).getByRole("button", { name: "Скасувати", exact: true }),
  );
  expect(select.value).toBe("old");
  expect(screen.getByDisplayValue("0")).toBeTruthy();
  expect(testing.updateResult).not.toHaveBeenCalled();
});
it("does not report saved data before loading or after a session loading error", async () => {
  supervised.current.mockRejectedValue(new Error("Сеанс недоступний"));
  render(<SupervisedTestPage />);
  expect(screen.getByText("Завантаження…")).toBeTruthy();
  await screen.findByText("Сеанс недоступний");
  expect(screen.getByText("Потребує уваги")).toBeTruthy();
  expect(screen.queryByText("Збережено", { exact: true })).toBeNull();
});

it("loads a psychologist's full profile before editing and preserves fields absent from a short list row", async () => {
  const user = userEvent.setup();
  const brief = {
    id: "psychologist",
    username: "psych",
    last_name: "ДЕМО",
    first_name: "Психолог",
    is_active: true,
    is_archived: false,
  };
  const full = {
    ...brief,
    position: "Збережена посада",
    email: "demo@example.invalid",
    pz_direction: "ppv",
    phone: "0000000000",
  };
  users.list.mockResolvedValue({ items: [brief], total: 1 });
  users.get.mockResolvedValue(full);
  users.update.mockResolvedValue({});
  memory(<PsychologistsPage />);
  await user.click(
    await screen.findByRole("button", { name: "Редагувати: ДЕМО Психолог" }),
  );
  expect(await screen.findByDisplayValue(full.email)).toBeTruthy();
  expect(screen.getByDisplayValue(full.position)).toBeTruthy();
  await user.click(
    screen.getByRole("button", { name: "Зберегти", exact: true }),
  );
  await waitFor(() => expect(users.update).toHaveBeenCalledTimes(1));
  expect(users.update).toHaveBeenCalledWith(
    "psychologist",
    expect.objectContaining({
      position: full.position,
      email: full.email,
      pz_direction: full.pz_direction,
      phone: full.phone,
    }),
  );
});

it("saves a methodic-bound manual draft while preserving blank and zero weights", async () => {
  const user = userEvent.setup();
  const methodic = { id: "own-method", name: "Навчальна форма" };
  questionnaires.saveManualDraft.mockResolvedValue({
    id: "draft",
    version: "r-test",
    checksum: "saved",
    authoring: { checked: false },
    issues: [{ section: "general", message: "Доповніть інструкцію." }],
  });
  memory(
    <QuestionnaireEditor
      manual
      initialMethodic={methodic}
      methodics={[methodic]}
      onClose={vi.fn()}
      onSaved={vi.fn()}
    />,
  );
  expect(screen.queryByLabelText("Методика з каталогу")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Шкали (1)" }));
  await user.type(screen.getByLabelText("Вага: запитання 1, Так"), "0");
  expect(screen.getByLabelText("Вага: запитання 1, Ні").value).toBe("");
  await user.click(
    screen.getByRole("button", { name: "Закрити", exact: true }),
  );
  const unsaved = screen.getByRole("dialog", { name: "Є незбережені зміни" });
  await user.click(
    within(unsaved).getByRole("button", { name: "Продовжити редагування" }),
  );
  expect(screen.getByLabelText("Вага: запитання 1, Так").value).toBe("0");
  await user.click(screen.getByRole("button", { name: "Зберегти чернетку" }));
  await screen.findByText(/Чернетку збережено/);
  const [, payload] = questionnaires.saveManualDraft.mock.calls[0];
  expect(payload).toMatchObject({ methodic_id: methodic.id, source: "" });
  expect(Object.values(payload.scoring.scales[0].weights)).toEqual([
    { yes: 0, no: null },
  ]);
  await user.click(screen.getByRole("button", { name: "Перевірка" }));
  await user.click(
    screen.getByRole("button", { name: "Доповніть інструкцію." }),
  );
  expect(screen.getByLabelText("Інструкція для респондента").value).toBe("");
});

it("replaces answer templates without carrying scores to different answers", async () => {
  const user = userEvent.setup();
  const methodic = { id: "own-method", name: "Навчальна форма" };
  questionnaires.saveManualDraft.mockResolvedValue({
    id: "draft",
    version: "r-test",
    checksum: "saved",
    issues: [],
  });
  memory(
    <QuestionnaireEditor
      manual
      initialMethodic={methodic}
      methodics={[methodic]}
      definition={{
        methodic_id: methodic.id,
        title: methodic.name,
        version: "1",
        source: "Контроль",
        content: {
          instructions: "Оберіть відповідь.",
          questions: [
            {
              id: "q",
              text: "Твердження",
              options: [
                { value: "yes", label: "Так" },
                { value: "no", label: "Ні" },
              ],
            },
          ],
        },
        scoring: {
          scales: [
            {
              id: "first",
              label: "Перша шкала",
              weights: { q: { yes: 0, no: -1.5 } },
            },
            { id: "second", label: "Друга шкала", weights: { q: null } },
          ],
        },
      }}
      onClose={vi.fn()}
      onSaved={vi.fn()}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Запитання (1)" }));
  const template = screen.getByLabelText("Шаблон відповідей для запитання 1");
  await user.selectOptions(template, "Правильно / Неправильно");
  let prompt = screen.getByRole("dialog", {
    name: "Замінити варіанти відповіді?",
  });
  await user.click(within(prompt).getByRole("button", { name: "Скасувати" }));
  expect(screen.getByLabelText("Варіант 1").value).toBe("Так");
  await user.selectOptions(template, "Правильно / Неправильно");
  prompt = screen.getByRole("dialog", { name: "Замінити варіанти відповіді?" });
  await user.click(
    within(prompt).getByRole("button", { name: "Застосувати шаблон" }),
  );
  await user.click(screen.getByRole("button", { name: "Додати варіант" }));
  await user.type(screen.getByLabelText("Варіант 3"), "Особливий варіант");
  await user.click(screen.getByRole("button", { name: "Шкали (2)" }));
  const newWeight = screen.getByLabelText("Вага: запитання 1, Правильно");
  expect(newWeight.value).toBe("");
  expect(screen.getByLabelText("Вага: запитання 1, Неправильно").value).toBe(
    "",
  );
  await user.type(newWeight, "0");
  await user.type(
    screen.getByLabelText("Вага: запитання 1, Особливий варіант"),
    "-1,5",
  );
  await user.selectOptions(screen.getByLabelText("Шкала"), "Друга шкала");
  expect(screen.getByRole("checkbox", { name: "Поза шкалою" }).checked).toBe(
    true,
  );
  await user.click(screen.getByRole("button", { name: "Зберегти чернетку" }));
  await waitFor(() =>
    expect(questionnaires.saveManualDraft).toHaveBeenCalledTimes(1),
  );
  const [, payload] = questionnaires.saveManualDraft.mock.calls[0];
  const answerIds = payload.content.questions[0].options.map(
    ({ value }) => value,
  );
  expect(answerIds).not.toContain("yes");
  expect(answerIds).not.toContain("no");
  expect(payload.scoring.scales.map(({ weights }) => weights.q)).toEqual([
    { [answerIds[0]]: 0, [answerIds[1]]: null, [answerIds[2]]: -1.5 },
    null,
  ]);
});

it("opens a paper result for the selected screening even when the event is outside the person's listed events", async () => {
  testing.listMethodics.mockResolvedValue([]);
  questionnaires.catalog.mockResolvedValue([]);
  users.get.mockResolvedValue({ id: "p", last_name: "Навчальна особа" });
  render(
    <TestResultForm
      initialRespondentId="p"
      sourceEvent={{ id: "screen", activity_type: "screening", date: "2026-03-05", content: "Ранковий скринінг" }}
      currentUser={{ role: "psychologist" }}
    />,
  );
  expect((await screen.findByDisplayValue("Паперовий бланк · перенести відповіді")).value).toBe("answers");
  const event = screen.getByDisplayValue(/Ранковий скринінг/);
  expect(event.value).toBe("screen");
  expect(event.disabled).toBe(true);
  expect(screen.getByDisplayValue("Скринінг").disabled).toBe(true);
  expect(screen.getByDisplayValue("05.03.2026")).toBeTruthy();
});


it.each([[true, "valid"], [false, "invalid"]])(
  "saves the explicitly reconfirmed %s manual assessment after a score edit",
  async (decision, expected) => {
    const user = userEvent.setup();
    const methodic = { id: "method", name: "Методика", category: "custom", scales: ["А", "Б"] };
    testing.listMethodics.mockResolvedValue([methodic]);
    testing.getResult.mockResolvedValue({
      id: "record", respondent: { id: "person" }, psychologist: { id: "psychologist" },
      methodic, test_date: "2020-01-02", scale_results: { А: "0", Б: "3" }, is_valid: decision,
    });
    testing.resultHistory.mockResolvedValue([]);
    testing.updateResult.mockResolvedValue({});
    render(<TestResultForm resultId="record" currentUser={{ id: "psychologist", role: "psychologist" }}
      onClose={() => {}} onSaved={() => {}} />);
    const score = await screen.findByDisplayValue("3");
    const assessment = screen.getByRole("combobox", { name: "Оцінка достовірності психологом" });
    await user.clear(score);
    await user.type(score, "4");
    expect(assessment.value).toBe("");
    await user.selectOptions(assessment, String(decision));
    await user.click(screen.getByRole("button", { name: "Зберегти" }));
    await waitFor(() => expect(testing.updateResult).toHaveBeenCalledWith("record", expect.objectContaining({
      scale_results: { А: "0", Б: "4" }, validity_assessment: expected,
    })));
  },
);
