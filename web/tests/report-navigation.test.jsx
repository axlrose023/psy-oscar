import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import AttemptDataTable from "../src/components/AttemptDataTable.jsx";
import DirectoryDataTable from "../src/components/DirectoryDataTable.jsx";
import QuestionnaireReport from "../src/components/QuestionnaireReport.jsx";
import { AttemptResultPage } from "../src/pages/Questionnaires.jsx";
import { questionnaires } from "../src/api/index.js";
import {
  reportSourceLabel,
  reportWarnings,
} from "../src/lib/report-presentation.js";

vi.mock("../src/api/index.js", () => ({
  questionnaires: { detail: vi.fn(), answers: vi.fn(), review: vi.fn() },
  testing: {},
  supervised: {},
  users: {},
}));
const hash = "a".repeat(64);
const result = {
  id: "attempt",
  status: "scored",
  revision: 1,
  title: "Методика",
  version: "source-2026-10-draft-2",
  checksum: hash,
  source: `МБДО.doc; SHA256 ${hash}`,
  respondent_name: "Демо Респондент",
  assigned_by_name: "Психолог",
  answered: 1,
  total: 1,
  calculation: {
    validity: "indeterminate",
    warnings: [
      "Попередній розрахунок за неперевіреною редакцією. Потрібна перевірка психологом-методистом.",
    ],
    checksum: "b".repeat(64),
  },
  warnings: [
    "Перенесено з наданого документа. Потрібна методична перевірка тексту, ключів і таблиць.",
    "Не підтверджено відповідність двох варіантів ключа шкали 5 групам норм; її T-бал не обчислюється.",
    "У таблиці поправок немає K=0. Для цього випадку скориговані показники недоступні.",
  ],
  report: {
    kind: "raw_scores",
    scales: [{ id: "K", label: "Корекція", raw: 21, t: 50 }],
    missing_t: [],
    validity_checks: [],
    peaks: [],
  },
};
const originalScroll = HTMLElement.prototype.scrollIntoView;
beforeEach(() => {
  const storage = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  });
  vi.stubGlobal("IntersectionObserver", undefined);
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  HTMLElement.prototype.scrollIntoView = vi.fn();
  questionnaires.detail.mockResolvedValue(result);
  questionnaires.answers.mockResolvedValue({
    items: [
      { question_id: "1", text: "Запитання для перевірки", label: "Так" },
    ],
    timing_available: false,
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  HTMLElement.prototype.scrollIntoView = originalScroll;
});
function page(withScrollRoot = false) {
  const router = createMemoryRouter(
    [
      {
        path: "/questionnaires/:id",
        element: withScrollRoot ? (
          <main className="content">
            <AttemptResultPage currentUser={{ role: "psychologist" }} />
          </main>
        ) : (
          <AttemptResultPage currentUser={{ role: "psychologist" }} />
        ),
      },
    ],
    { initialEntries: ["/questionnaires/attempt"] },
  );
  render(<RouterProvider router={router} />);
}

it("opens a whole testing row or mobile card exactly once and preserves the separate person action", async () => {
  const user = userEvent.setup(),
    open = vi.fn(),
    person = vi.fn();
  const attempt = {
    id: "attempt",
    title: "МБДО",
    status: "cancelled",
    version: "2",
    respondent_name: "Людина",
    respondent_id: "person",
    answered: 0,
    total: 377,
    created_at: "2026-11-16T10:00:00Z",
  };
  render(<AttemptDataTable data={[attempt]} onOpen={open} onPerson={person} />);
  const row = within(screen.getByRole("table")).getByRole("row", {
    name: /Відкрити тестування/,
  });
  await user.click(within(row).getByText("Скасовано"));
  expect(open).toHaveBeenCalledTimes(1);
  await user.click(within(row).getByRole("button", { name: "Переглянути" }));
  expect(open).toHaveBeenCalledTimes(2);
  await user.click(within(row).getByRole("button", { name: "Людина" }));
  expect(person).toHaveBeenCalledWith("person");
  expect(open).toHaveBeenCalledTimes(2);
  row.focus();
  await user.keyboard("{Enter}");
  expect(open).toHaveBeenCalledTimes(3);
  await user.click(within(screen.getByRole("article")).getByText("Скасовано"));
  expect(open).toHaveBeenCalledTimes(4);
  vi.spyOn(window, "getSelection").mockReturnValue({
    toString: () => "скопійований текст",
  });
  fireEvent.click(row);
  expect(open).toHaveBeenCalledTimes(4);
});

it("keeps edit and archive actions separate from opening a person's row", async () => {
  const user = userEvent.setup(),
    open = vi.fn(),
    edit = vi.fn(),
    archive = vi.fn();
  render(
    <DirectoryDataTable
      data={[
        { id: "person", first_name: "Ім'я", is_active: true, can_edit_respondent: true },
        { id: "other", first_name: "Друга картка", is_active: true, can_edit_respondent: false },
      ]}
      onOpen={open}
      onEdit={edit}
      onArchive={archive}
    />,
  );
  const row = within(screen.getByRole("table")).getByRole("row", {
    name: /Відкрити досьє: Ім'я/,
  });
  expect(screen.queryByRole("button", { name: "Редагувати: Друга картка" })).toBeNull();
  await user.click(within(row).getByRole("button", { name: /Редагувати:/ }));
  await user.click(within(row).getByRole("button", { name: /Архівувати:/ }));
  expect(edit).toHaveBeenCalledTimes(1);
  expect(archive).toHaveBeenCalledTimes(1);
  expect(open).not.toHaveBeenCalled();
});

it("shows actionable limitations without import history, hashes or irrelevant K=0 warnings to a psychologist", async () => {
  const before = JSON.stringify(result);
  page();
  await screen.findByRole("heading", { name: "Результат тестування" });
  expect(screen.getByText(/Результат попередній/)).toBeTruthy();
  expect(screen.getByText(/Шкала 5: T-бал недоступний/)).toBeTruthy();
  expect(document.body.textContent).not.toContain("SHA256");
  expect(document.body.textContent).not.toContain(hash);
  expect(screen.getByText("source-2026-10-draft-2", { exact: true })).toBeTruthy();
  expect(document.body.textContent).not.toContain("Перенесено з наданого");
  expect(document.body.textContent).not.toContain("За K=0");
  expect(JSON.stringify(result)).toBe(before);
});

it("retains administrative provenance and conditionally explains a real K=0 limitation", async () => {
  const user = userEvent.setup();
  render(<QuestionnaireReport data={result} showTechnical />);
  await user.click(screen.getByText("Технічні відомості"));
  expect(screen.getByText(result.source)).toBeTruthy();
  const zero = {
    ...result,
    report: { ...result.report, scales: [{ id: "K", raw: 0 }] },
  };
  expect(reportWarnings(zero).some((w) => w.includes("За K=0"))).toBe(true);
  expect(reportSourceLabel(result.source)).toBe("МБДО.doc");
  expect(
    reportWarnings({
      ...result,
      warnings: [
        "Додаткове правило конкретної методики",
        "Шкала X: особливе обмеження",
      ],
    }),
  ).toContain("Додаткове правило конкретної методики");
  expect(
    reportWarnings({ ...result, warnings: ["Шкала X: особливе обмеження"] }),
  ).toContain("Шкала X: особливе обмеження");
});

it("scrolls each navigation item to its section while keeping all report sections present", async () => {
  const calls = [];
  HTMLElement.prototype.scrollIntoView = function (options) {
    calls.push({ id: this.id, options });
  };
  const user = userEvent.setup();
  page();
  await screen.findByRole("heading", { name: "Результат тестування" });
  for (const [name, id] of [
    ["Висновки", "result-conclusion"],
    ["Відповіді на запитання", "result-answers"],
    ["Шкали", "result-scales"],
  ]) {
    await user.click(screen.getByRole("button", { name, exact: true }));
    expect(calls.at(-1)).toEqual({
      id,
      options: { behavior: "smooth", block: "start" },
    });
    expect(document.activeElement.id).toBe(id);
  }
  await screen.findAllByText("Запитання для перевірки");
  expect(document.querySelector("#result-conclusion .qr-review")).toBeTruthy();
  expect(document.querySelector(".qr-hidden")).toBeNull();
});

it("retries answer loading in place without hiding the result or conclusion", async () => {
  questionnaires.answers.mockRejectedValueOnce(new Error("Тимчасовий збій"));
  const user = userEvent.setup();
  page();
  await screen.findByRole("heading", { name: "Результат тестування" });
  await user.click(
    screen.getByRole("button", { name: "Відповіді на запитання", exact: true }),
  );
  await screen.findByText(/Тимчасовий збій/);
  await user.click(
    within(document.getElementById("result-answers")).getByRole("button", {
      name: "Повторити",
    }),
  );
  await screen.findAllByText("Запитання для перевірки");
  expect(questionnaires.answers).toHaveBeenCalledTimes(2);
  expect(document.getElementById("result-scales")).toBeTruthy();
});

it("scrolls only the report container so the application header stays in place", async () => {
  const user = userEvent.setup();
  page(true);
  await screen.findByRole("heading", { name: "Результат тестування" });
  const root = document.querySelector(".content");
  root.scrollTop = 100;
  root.scrollTo = vi.fn();
  root.getBoundingClientRect = () => ({ top: 64 });
  document.querySelector(".result-section-nav").getBoundingClientRect = () => ({
    height: 48,
  });
  document.getElementById("result-conclusion").getBoundingClientRect = () => ({
    top: 500,
  });
  await user.click(
    screen.getByRole("button", { name: "Висновки", exact: true }),
  );
  expect(root.scrollTo).toHaveBeenCalledWith({ top: 472, behavior: "smooth" });
  expect(HTMLElement.prototype.scrollIntoView).not.toHaveBeenCalled();
  expect(document.activeElement.id).toBe("result-conclusion");
});

it("prints requested answers even if their section was never opened", async () => {
  const print = vi.spyOn(window, "print").mockImplementation(() => {}),
    user = userEvent.setup();
  page();
  await screen.findByRole("heading", { name: "Результат тестування" });
  expect(questionnaires.answers).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Друк / PDF" }));
  await user.click(
    screen.getByRole("checkbox", { name: "Додати відповіді на запитання" }),
  );
  await user.click(screen.getByRole("button", { name: "Відкрити друк" }));
  await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
  expect(
    document.querySelector("#result-answers .qr-export-only").textContent,
  ).toContain("Запитання для перевірки");
  const printedReview = document.querySelector(
    "#result-conclusion .qr-export-only",
  );
  expect(printedReview.textContent).toContain("Оцінка психолога");
  expect(
    printedReview.compareDocumentPosition(
      document.getElementById("result-answers"),
    ) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});
