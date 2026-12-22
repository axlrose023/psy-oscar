import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useRef } from "react";
import useWorkspaceScroll from "../src/hooks/useWorkspaceScroll.js";
import {
  cleanup,
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  createMemoryRouter,
  RouterProvider,
  useLocation,
} from "react-router-dom";
import {
  ClinicalWorkflowContext,
  useClinicalWorkflow,
  WORKSPACE_STORAGE_KEY,
} from "../src/lib/clinical-workflow.jsx";
import { ClinicalWorkflowProvider } from "../src/components/ClinicalWorkflowProvider.jsx";
import MethodicLibrary from "../src/components/MethodicLibrary.jsx";
import QuestionnairesPage from "../src/pages/Questionnaires.jsx";
import MethodicPreview from "../src/components/MethodicPreview.jsx";
import WorkQueue from "../src/components/WorkQueue.jsx";
import AssessmentAssign from "../src/components/AssessmentAssign.jsx";
import AssessmentComparison from "../src/components/AssessmentComparison.jsx";
import RespondentDossier from "../src/components/RespondentDossier.jsx";
import SupervisedTestPage from "../src/pages/SupervisedTest.jsx";
import TrainingSessionForm from "../src/components/TrainingSessionForm.jsx";
import { compareAttempts } from "../src/lib/assessment-comparison.js";
import {
  questionnaires,
  supervised,
  testing,
  training,
  users,
  workflow,
} from "../src/api/index.js";

vi.mock("../src/api/index.js", () => ({
  workflow: {
    queue: vi.fn(),
    preview: vi.fn(),
    templates: vi.fn(),
    createTemplate: vi.fn(),
    assign: vi.fn(),
    personAssessments: vi.fn(),
  },
  questionnaires: { assign: vi.fn(), catalog: vi.fn(), list: vi.fn() },
  testing: { dossier: vi.fn(), listMethodics: vi.fn() },
  users: { get: vi.fn() },
  supervised: { current: vi.fn(), next: vi.fn() },
  training: { detail: vi.fn(), plans: vi.fn(), save: vi.fn() },
}));
vi.mock("../src/components/ProfileComparisonChart.jsx", () => ({
  default: () => <div>Профілі</div>,
}));
const person = {
  id: "person",
  last_name: "Демо",
  first_name: "Людина",
  role: "respondent",
  is_active: true,
};
const methodic = {
  id: "m1",
  name: "Перевірена методика",
  short_name: "М1",
  category: "main",
};
const version = {
  id: "v1",
  methodic_id: "m1",
  title: "Перевірена методика",
  version: "1",
  status: "published",
  total: 2,
  norm_groups: { men: "Чоловіча таблиця" },
  warnings: [],
};
const manual = {
  id: "m2",
  name: "Методика ручного внесення",
  category: "other",
};
const dossier = {
  respondent: person,
  can_assign_questionnaires: false,
  test_results: [],
  interviews: [],
  certificates: [],
  protocols: [],
};
const options = [
  { value: "yes", label: "Правильно" },
  { value: "no", label: "Неправильно" },
];
function Location() {
  const l = useLocation();
  return <output>{l.pathname + l.search}</output>;
}
function page(element) {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: (
          <ClinicalWorkflowContext.Provider
            value={{ enabled: true, available: true, setEnabled: vi.fn() }}
          >
            {element}
          </ClinicalWorkflowContext.Provider>
        ),
      },
      { path: "/assessments/:id", element: <Location /> },
      { path: "/questionnaires/:id", element: <Location /> },
    ],
    { initialEntries: ["/"] },
  );
  render(<RouterProvider router={router} />);
  return router;
}
beforeEach(() => {
  vi.clearAllMocks();
  const storage = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (k) => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, v),
    removeItem: (k) => storage.delete(k),
  });
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  workflow.templates.mockResolvedValue([]);
  workflow.personAssessments.mockResolvedValue([]);
  users.get.mockResolvedValue(person);
  testing.dossier.mockResolvedValue(dossier);
  workflow.preview.mockResolvedValue({
    title: version.title,
    instructions: "Відповідайте за поточним станом",
    page: 1,
    total: 2,
    items: [
      { id: "1", text: "Перший пункт", options },
      { id: "2", text: "Другий пункт", options },
    ],
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("distinguishes electronic and manual methods, filters favorites, and preserves the selected methodic", async () => {
  const user = userEvent.setup(),
    assign = vi.fn();
  page(
    <MethodicLibrary
      catalog={[version]}
      methodics={[methodic, manual]}
      onAssign={assign}
    />,
  );
  expect(screen.getByText("2 запитань · Електронне проходження")).toBeTruthy();
  expect(screen.getByText("Ручне внесення результату")).toBeTruthy();
  await user.click(
    screen.getByRole("button", {
      name: "Додати в обране: Перевірена методика",
    }),
  );
  await user.click(screen.getByRole("button", { name: "Обрані", exact: true }));
  expect(screen.queryByRole("heading", { name: manual.name })).toBeNull();
  await user.click(
    screen.getByRole("button", { name: "Призначити", exact: true }),
  );
  expect(assign).toHaveBeenCalledWith(version, {});
});

it("switches from a single assignment already in the catalogue to the set with its original choices", async () => {
  const user = userEvent.setup();
  questionnaires.catalog.mockResolvedValue([version]);
  testing.listMethodics.mockResolvedValue([methodic]);
  page(<QuestionnairesPage currentUser={{ role: "psychologist" }} initialTab="catalog" respondentId="person" />);
  await user.click(await screen.findByRole("button", { name: "Призначити", exact: true }));
  await user.selectOptions(screen.getByLabelText("Напрям роботи"), "screening");
  await user.selectOptions(screen.getByLabelText("Таблиця норм за методикою"), "men");
  await user.click(screen.getByRole("button", { name: "Обрати набір методик" }));
  expect(screen.queryByRole("button", { name: "Обрати набір методик" })).toBeNull();
  expect(screen.getByRole("checkbox", { name: "До набору" }).checked).toBe(true);
  await user.click(screen.getByRole("button", { name: "Призначити набір" }));
  expect(screen.getByLabelText("Напрям роботи").value).toBe("screening");
  expect(screen.getByLabelText("Таблиця норм", { exact: true }).value).toBe("men");
  expect(workflow.assign).not.toHaveBeenCalled();
});

it("keeps the testing tabs mounted and reuses the loaded catalogue and assignments", async () => {
  questionnaires.catalog.mockResolvedValue([version]);
  questionnaires.list.mockResolvedValue({ items: [], total: 0 });
  testing.listMethodics.mockResolvedValue([methodic]);
  const user = userEvent.setup();
  page(<QuestionnairesPage currentUser={{ role: "psychologist" }} />);
  const initial = await screen.findByText("Тестувань не знайдено");
  const catalogTab = screen.getByRole("button", { name: "Каталог методик" });
  await user.click(catalogTab);
  await screen.findByText(methodic.name, { exact: true });
  expect(screen.getByRole("button", { name: "Каталог методик" })).toBe(catalogTab);
  await user.click(screen.getByRole("button", { name: "Призначення", exact: true }));
  expect(screen.getByText("Тестувань не знайдено")).toBe(initial);
  expect(questionnaires.catalog).toHaveBeenCalledTimes(1);
  expect(questionnaires.list).toHaveBeenCalledTimes(1);
});

it("keeps other saved sets usable when an edition has been archived", async () => {
  const user = userEvent.setup();
  workflow.templates.mockResolvedValue([
    { id: "old", name: "Архівний набір", version_ids: ["retired"] },
    { id: "active", name: "Чинний набір", version_ids: [version.id] },
  ]);
  page(<MethodicLibrary catalog={[version]} methodics={[methodic]} />);
  await user.click(screen.getByRole("button", { name: "Мої набори" }));
  const archived = (await screen.findByText("Архівний набір")).closest(".workspace-template-row");
  const active = screen.getByText("Чинний набір").closest(".workspace-template-row");
  expect(within(archived).getByRole("button", { name: "Призначити" }).disabled).toBe(true);
  await user.click(within(active).getByRole("button", { name: "Призначити" }));
  expect(screen.getByLabelText("Назва обстеження").value).toBe("Чинний набір");
  expect(screen.getByLabelText("Таблиця норм").value).toBe("");
  expect(workflow.assign).not.toHaveBeenCalled();
});

it("previews source instructions and answer labels without creating an attempt", async () => {
  const user = userEvent.setup();
  page(
    <MethodicLibrary
      catalog={[version]}
      methodics={[methodic]}
      onAssign={vi.fn()}
    />,
  );
  await user.click(screen.getByText("Докладніше"));
  await user.click(
    screen.getByRole("button", { name: "Переглянути інструкцію й запитання" }),
  );
  await screen.findByText("Відповідайте за поточним станом");
  expect(screen.getAllByText("Правильно").length).toBe(2);
  expect(questionnaires.assign).not.toHaveBeenCalled();
  expect(workflow.assign).not.toHaveBeenCalled();
});

it("requires a norm choice and retries a set assignment with the same request ID", async () => {
  const user = userEvent.setup();
  workflow.assign
    .mockRejectedValueOnce(new Error("Тимчасовий збій"))
    .mockResolvedValueOnce({ id: "set" });
  page(
    <AssessmentAssign
      versions={[
        version,
        { ...version, id: "v2", title: "Інша методика", norm_groups: {} },
      ]}
      respondentId="person"
      onClose={vi.fn()}
    />,
  );
  await user.click(
    screen.getByRole("button", { name: "Призначити обстеження" }),
  );
  expect(workflow.assign).not.toHaveBeenCalled();
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Таблиця норм" }),
    "men",
  );
  await user.click(
    screen.getByRole("button", { name: "Призначити обстеження" }),
  );
  await screen.findByText("Тимчасовий збій");
  await user.click(
    screen.getByRole("button", { name: "Призначити обстеження" }),
  );
  await screen.findByText("/assessments/set");
  expect(workflow.assign.mock.calls[0][0].request_id).toBe(
    workflow.assign.mock.calls[1][0].request_id,
  );
  expect(workflow.assign.mock.calls[1][0].items).toEqual([
    { version_id: "v1", norm_group: "men" },
    { version_id: "v2", norm_group: null },
  ]);
});

it("uses server queue totals and opens the conclusion directly", async () => {
  const user = userEvent.setup();
  workflow.queue.mockResolvedValue({
    counts: { pending: 42, assigned: 3, in_progress: 1, reviewed: 2 },
    page: 1,
    total: 42,
    items: [
      {
        id: "a",
        title: "Методика",
        respondent_name: "Демо Людина",
        created_at: "2026-11-16T10:00:00Z",
        status: "scored",
      },
    ],
  });
  page(<WorkQueue compact />);
  await screen.findByText("Демо Людина");
  expect(screen.getByText("42", { selector: "button span" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: /Демо Людина/ }));
  await screen.findByText("/questionnaires/a?section=conclusion");
});

it("keeps queue tabs and totals stable during a switch and ignores superseded results", async () => {
  const user = userEvent.setup();
  const counts = { pending: 1, assigned: 3, in_progress: 1, reviewed: 2 };
  let completeAssigned, completeReviewed;
  workflow.queue.mockResolvedValueOnce({ counts, page: 1, total: 1, items: [{
    id: "old", title: "Initial method", respondent_name: "Initial person", created_at: "2026-11-16T10:00:00Z", status: "scored",
  }] }).mockImplementationOnce(() => new Promise((resolve) => { completeAssigned = resolve; }))
    .mockImplementationOnce(() => new Promise((resolve) => { completeReviewed = resolve; }));
  page(<WorkQueue compact />);
  await screen.findByText("Initial person");
  const assigned = screen.getByRole("button", { name: /Призначені\s*3/ });
  await user.click(assigned);
  expect(screen.getByRole("button", { name: /Призначені\s*3/ })).toBe(assigned);
  expect(screen.queryByText("Initial person")).toBeNull();
  expect(screen.getByText("Завантаження черги…").closest("[aria-busy=true]")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: /Оцінені\s*2/ }));
  await act(async () => completeReviewed({ counts, page: 1, total: 0, items: [] }));
  await screen.findByText("Тестувань у цьому розділі поки немає.");
  await act(async () => completeAssigned({ counts, page: 1, total: 1, items: [{
    id: "late", title: "Late method", respondent_name: "Late person", created_at: "2026-11-16T10:00:00Z", status: "assigned",
  }] }));
  expect(screen.queryByText("Late person")).toBeNull();
  expect(screen.getByRole("button", { name: /Оцінені\s*2/ }).getAttribute("aria-pressed")).toBe("true");
});

it("keeps a full dossier out of modal focus management and respects assignment permissions", async () => {
  page(
    <RespondentDossier
      presentation="page"
      respondentId="person"
      currentUser={{ role: "psychologist" }}
      onClose={vi.fn()}
    />,
  );
  await screen.findByRole("heading", { name: "Демо Людина" });
  expect(
    screen.getByRole("button", { name: "Призначити тестування" }).disabled,
  ).toBe(true);
  expect(document.querySelector(".scrim")).toBeNull();
  expect(document.querySelector(".dossier-full-page")).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(
    screen.getByRole("button", { name: "Повернутися до списку" }),
  ).toBeTruthy();
});

it("labels a fully cancelled assessment in the legacy dossier overview", async () => {
  const user = userEvent.setup();
  workflow.personAssessments.mockResolvedValue([
    {
      id: "cancelled-set",
      name: "Повна відмова",
      status: "cancelled",
      completed: 0,
      total: 2,
    },
    {
      id: "interrupted-set",
      name: "Частковий результат",
      status: "interrupted",
      completed: 1,
      total: 2,
    },
  ]);
  page(
    <RespondentDossier
      presentation="page"
      activeTab="legacy-overview"
      respondentId="person"
      currentUser={{ role: "psychologist" }}
    />,
  );
  const cancelled = await screen.findByRole("button", {
    name: /Повна відмова.*Скасовано.*0 \/ 2/,
  });
  expect(screen.getByRole("button", {
    name: /Частковий результат.*Перервано.*1 \/ 2/,
  })).toBeTruthy();
  await user.click(cancelled);
  expect(await screen.findByText("/assessments/cancelled-set")).toBeTruthy();
});

it("compares every scale while preserving zero, missing values and compatible norms", async () => {
  const first = {
    id: "1",
    version_id: "v",
    norm_group: "men",
    submitted_at: "2026-01-01T10:00:00Z",
    validity: "indeterminate",
    scales: [
      { id: "a", label: "Шкала А", raw: 0, t: null },
      { id: "b", label: "Шкала Б", raw: 5, t: 40 },
    ],
  };
  const second = {
    ...first,
    id: "2",
    submitted_at: "2026-02-01T10:00:00Z",
    scales: [
      { id: "a", label: "Шкала А", raw: 3, t: null },
      { id: "b", label: "Шкала Б", raw: 5, t: 42 },
    ],
  };
  expect(compareAttempts(first, second)).toMatchObject([
    { before: 0, after: 3, delta: 3 },
    { delta: 0 },
  ]);
  expect(compareAttempts(first, second, "t")[0].delta).toBeNull();
  expect(() =>
    compareAttempts(first, { ...second, norm_group: "women" }),
  ).toThrow(/однакової редакції/);
  const user = userEvent.setup();
  page(
    <AssessmentComparison
      attempts={[first, second]}
      unit="raw"
      onOpen={vi.fn()}
    />,
  );
  expect(screen.getByRole("rowheader", { name: "Шкала Б" })).toBeTruthy();
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Друге тестування" }),
    "1",
  );
  expect(screen.getByText("Оберіть два різні тестування.")).toBeTruthy();
});

it("waits for explicit continuation between methods and then shows the next instruction", async () => {
  supervised.current.mockResolvedValue({
    id: "a",
    status: "scored",
    answered: 2,
    total: 2,
    assessment_progress: {
      position: 1,
      total: 2,
      completed: 1,
      has_next: true,
    },
  });
  supervised.next.mockResolvedValue({
    id: "b",
    status: "assigned",
    answered: 0,
    total: 1,
    answers: {},
    content: {
      instructions: "Інструкція другої методики",
      questions: [{ id: "1", text: "Пункт", options }],
    },
    assessment_progress: {
      position: 2,
      total: 2,
      completed: 1,
      has_next: false,
    },
  });
  const user = userEvent.setup();
  page(<SupervisedTestPage />);
  await screen.findByRole("heading", { name: "Методику завершено" });
  expect(supervised.next).not.toHaveBeenCalled();
  await user.click(
    screen.getByRole("button", { name: "До наступної методики" }),
  );
  await screen.findByText("Інструкція другої методики");
  expect(supervised.next).toHaveBeenCalledWith("a");
});

it("preserves explicitly entered zero training hours and per-person results", async () => {
  const record = {
    event_id: "e",
    date: "2026-11-16",
    event_status: "completed",
    revision: 1,
    recorded: true,
    plan_id: null,
    unit: "Підрозділ",
    topic: "Тема",
    method: "Вправи",
    location: "Зала",
    leader_name: "Психолог",
    unit_minutes: 50,
    planned_units: 1,
    actual_units: 1,
    attendance: [
      {
        respondent_id: "person",
        name: "Демо Людина",
        status: "present",
        credited_units: 1,
        result: "Виконано",
      },
    ],
  };
  training.detail.mockResolvedValue(record);
  training.plans.mockResolvedValue([]);
  training.save.mockImplementation(async (id, body) => ({
    ...record,
    ...body,
    revision: 2,
  }));
  const saved = vi.fn(),
    user = userEvent.setup();
  page(<TrainingSessionForm eventId="e" onClose={vi.fn()} onSaved={saved} />);
  await screen.findByText("Демо Людина");
  const actual = screen.getByRole("spinbutton", {
      name: "Фактично проведено, навч. год",
    }),
    credit = screen.getByRole("spinbutton", { name: "Зараховано годин — Демо Людина" });
  await user.clear(actual);
  await user.type(actual, "0");
  await user.clear(credit);
  await user.type(credit, "0");
  await user.click(screen.getByRole("button", { name: "Зберегти облік" }));
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(training.save.mock.calls[0][1]).toMatchObject({
    actual_units: 0,
    attendance: [{ credited_units: 0, result: "Виконано" }],
  });
});

function Preference() {
  const c = useClinicalWorkflow();
  return (
    <>
      <output>{c.enabled ? "Новий" : "Попередній"}</output>
      <button onClick={() => c.setEnabled(!c.enabled)}>Змінити вигляд</button>
    </>
  );
}

function ScrollView({ path, long = true }) {
  const ref = useRef(null);
  useWorkspaceScroll(ref, path, true);
  return (
    <main ref={ref} data-testid="scroll-view">
      {long && <div>Завантажені записи</div>}
    </main>
  );
}
it("restores a list after asynchronous loading and lets user scrolling cancel restoration", async () => {
  const height = vi
    .spyOn(HTMLElement.prototype, "scrollHeight", "get")
    .mockImplementation(function () {
      return this.textContent ? 1200 : 0;
    });
  const originalScroll = HTMLElement.prototype.scrollTo;
  HTMLElement.prototype.scrollTo = vi.fn(function (_x, y) {
    this.scrollTop = Math.min(y, this.scrollHeight);
  });
  const page = render(<ScrollView path="/test-list" />);
  const el = screen.getByTestId("scroll-view");
  el.scrollTop = 480;
  fireEvent.scroll(el);
  page.rerender(<ScrollView path="/test-result" />);
  page.rerender(<ScrollView path="/test-list" long={false} />);
  expect(el.scrollTop).toBe(0);
  page.rerender(<ScrollView path="/test-list" />);
  await waitFor(() => expect(el.scrollTop).toBe(480));
  page.rerender(<ScrollView path="/test-result" />);
  page.rerender(<ScrollView path="/test-list" long={false} />);
  fireEvent.wheel(el);
  page.rerender(<ScrollView path="/test-list" />);
  await Promise.resolve();
  expect(el.scrollTop).toBe(0);
  if (originalScroll) HTMLElement.prototype.scrollTo = originalScroll;
  else delete HTMLElement.prototype.scrollTo;
  height.mockRestore();
});
it("rolls back the whole workspace without changing data and honors the project switch", async () => {
  const user = userEvent.setup();
  render(
    <ClinicalWorkflowProvider>
      <Preference />
    </ClinicalWorkflowProvider>,
  );
  expect(screen.getByText("Новий")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Змінити вигляд" }));
  expect(screen.getByText("Попередній")).toBeTruthy();
  expect(localStorage.getItem(WORKSPACE_STORAGE_KEY)).toBe("0");
  localStorage.setItem(WORKSPACE_STORAGE_KEY, "1");
  fireEvent(
    window,
    new StorageEvent("storage", { key: WORKSPACE_STORAGE_KEY }),
  );
  await screen.findByText("Новий");
  cleanup();
  render(
    <ClinicalWorkflowProvider availability={false}>
      <Preference />
    </ClinicalWorkflowProvider>,
  );
  await user.click(screen.getByRole("button", { name: "Змінити вигляд" }));
  expect(screen.getByText("Попередній")).toBeTruthy();
});

it("resets only the preview drawer when paging and keeps instructions available", async () => {
  const user = userEvent.setup();
  workflow.preview
    .mockResolvedValueOnce({
      instructions: "Інструкція джерела",
      page: 1,
      total: 21,
      items: [{ id: "1", text: "Початкове запитання", options }],
    })
    .mockResolvedValueOnce({
      instructions: "Інструкція джерела",
      page: 2,
      total: 21,
      items: [{ id: "21", text: "Останнє запитання", options }],
    });
  const { container } = render(
    <main data-testid="underlying">
      <MethodicPreview version={{ ...version, total: 21 }} onClose={vi.fn()} />
    </main>,
  );
  await screen.findByRole("heading", { name: "1. Початкове запитання" });
  const drawer = container.querySelector(".drawer"),
    parent = screen.getByTestId("underlying");
  drawer.scrollTop = 700;
  parent.scrollTop = 400;
  await user.click(screen.getByRole("button", { name: "Наступні" }));
  await screen.findByRole("heading", { name: "21. Останнє запитання" });
  expect(drawer.scrollTop).toBe(0);
  expect(parent.scrollTop).toBe(400);
  expect(container.querySelector("details").open).toBe(false);
  await user.click(screen.getByText("Інструкція"));
  expect(container.querySelector("details").open).toBe(true);
  expect(workflow.assign).not.toHaveBeenCalled();
});

it("lets the psychologist confirm an unchanged journal for a rescheduled date", async () => {
  const record = {
    event_id: "rescheduled", date: "2026-12-11", event_status: "postponed",
    can_write: true, needs_update: true, recorded: true, revision: 1,
    plan_id: null, unit: "Група", topic: "Тема", method: "Вправи", location: "Клас",
    leader_name: "Психолог", planned_units: 1, actual_units: null, unit_minutes: 45, attendance: [],
  };
  training.detail.mockResolvedValue(record);
  training.plans.mockResolvedValue([]);
  training.save.mockResolvedValue({ ...record, needs_update: false, revision: 2 });
  const saved = vi.fn();
  page(<TrainingSessionForm eventId="rescheduled" onClose={vi.fn()} onSaved={saved} />);
  const submit = await screen.findByRole("button", { name: "Зберегти облік" });
  await userEvent.click(submit);
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(submit.disabled).toBe(true);
});
