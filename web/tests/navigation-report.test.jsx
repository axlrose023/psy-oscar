import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider, useNavigate } from "react-router-dom";
import { ClinicalWorkflowContext } from "../src/lib/clinical-workflow.jsx";
import { ProcessWorkspaceContext, useProcessWorkspace } from "../src/lib/use-process-workspace.js";
import { Sidebar, TopBar } from "../src/components/Shell.jsx";
import RespondentReportPage, {
  ReportRecord,
} from "../src/pages/RespondentReport.jsx";
import {
  loadRespondentResults,
  reportRecords,
} from "../src/lib/respondent-report.js";
import { users, testing, questionnaires } from "../src/api/index.js";
vi.mock("../src/api/index.js", () => ({
  reporting: { personOptions: async () => ({ can_view_summary: true }) },
  users: { get: vi.fn(), me: vi.fn() },
  testing: { listResults: vi.fn() },
  questionnaires: { detail: vi.fn() },
}));
const person = { id: "p", last_name: "Демо", first_name: "Людина" };
const manual = {
  id: "r1",
  respondent: person,
  psychologist: { last_name: "Психолог" },
  methodic: { id: "m1", name: "Архівна ручна методика", is_active: false },
  test_date: "2026-11-15",
  activity_type: "ppv",
  scale_results: { Нуль: 0 },
  notes: "Збережена примітка",
  is_valid: false,
};
const electronic = {
  ...manual,
  id: "r2",
  attempt_id: "a2",
  methodic: { id: "m2", name: "Електронна методика" },
  test_date: "2026-11-16",
  activity_type: "adaptation",
};
const detail = {
  id: "a2",
  respondent_id: "p",
  status: "scored",
  version: "2",
  norm_group_label: "Чоловіча таблиця",
  answered: 2,
  total: 2,
  calculation: { validity: "indeterminate" },
  report: {
    kind: "mbdo",
    scales: [
      {
        id: "5",
        label: "Шкала 5",
        raw: null,
        t: null,
        corrected: null,
        alternatives: { "5_variant_1": 0, "5_variant_2": 3 },
        issue: "Відповідність ключа не підтверджено",
      },
      { id: "L", label: "L", raw: 0, t: 0, corrected: 0 },
    ],
  },
  conclusion: "Збережений висновок",
  reviewed_at: "2026-11-16T10:00:00Z",
  reviewed_by_name: "Психолог",
  warnings: ["Зауваження джерела"],
  source: "Джерело.doc; SHA256 " + "a".repeat(64),
};
function mount(element, url = "/") {
  const router = createMemoryRouter(
    [
      {
        path: url.includes("/respondents/") ? "/respondents/:id/report" : "*",
        element: (
          <ClinicalWorkflowContext.Provider
            value={{ enabled: true, available: true }}
          >
            {element}
          </ClinicalWorkflowContext.Provider>
        ),
      },
      { path: "/questionnaires/:id", element: <h1>Результат тестування</h1> },
    ],
    { initialEntries: [url] },
  );
  render(<RouterProvider router={router} />);
  return router;
}
beforeEach(() => {
  sessionStorage.clear();
  vi.clearAllMocks();
  users.get.mockResolvedValue(person);
  testing.listResults.mockResolvedValue({
    items: [manual, electronic],
    total: 2,
  });
  questionnaires.detail.mockResolvedValue(detail);
  vi.stubGlobal("print", vi.fn());
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("shows one catalogue and highlights only its matching query in the sidebar", async () => {
  const user = userEvent.setup();
  mount(
    <Sidebar role="psychologist" expanded />,
    "/questionnaires?tab=catalog",
  );
  await user.click(screen.getByRole("button", { name: "Тестування" }));
  const links = screen.getAllByRole("link");
  expect(
    links.filter(
      (l) => l.getAttribute("href") === "/questionnaires?tab=catalog",
    ),
  ).toHaveLength(1);
  expect(
    links
      .filter((l) => l.getAttribute("aria-current") === "page")
      .map((l) => l.textContent),
  ).toEqual(["Каталог методик"]);
  expect(screen.queryByRole("button", { name: "Методики" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Психологи" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Мій профіль" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Планування" }));
  expect(
    screen.getByRole("link", { name: "Облік ППсП" }).getAttribute("href"),
  ).toBe("/planning/ppsp");
});

it("closes navigation disclosures on Escape or when focus leaves", async () => {
  const user = userEvent.setup();
  mount(
    <>
      <TopBar currentUser={{ username: "Психолог" }} expanded />
      <Sidebar role="psychologist" expanded={false} />
    </>,
  );
  const account = screen.getByRole("button", { name: /Психолог/ });
  const testing = screen.getByRole("button", { name: "Тестування" });
  const destinations = [
    [account, "button", "Мій профіль", "Вийти з кабінету"],
    [testing, "link", "Призначені тестування", "Каталог методик"],
  ];

  for (const [trigger, role, first, last] of destinations) {
    await user.click(trigger);
    await user.tab();
    const item = screen.getByRole(role, { name: first });
    expect(document.activeElement).toBe(item);
    const popover = document.getElementById(
      trigger.getAttribute("aria-controls"),
    );
    expect(popover?.contains(item)).toBe(true);
    if (trigger === account) expect(popover.textContent).not.toContain("Вигляд і компоненти");
    await user.keyboard("{Escape}");
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    await user.keyboard("{Enter}");
    screen.getByRole(role, { name: last }).focus();
    await user.tab();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  }
});

it("keeps an expanded sidebar section open after navigation and remount", async () => {
  const user = userEvent.setup();
  const router = mount(<Sidebar role="psychologist" expanded />);
  const testing = screen.getByRole("button", { name: "Тестування" });
  await user.click(testing);
  await user.click(screen.getByRole("link", { name: "Результати тестування" }));
  expect(router.state.location.pathname).toBe("/testing");
  expect(testing.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByRole("link", { name: "Результати тестування" }).getAttribute("aria-current")).toBe("page");
  cleanup();
  mount(<Sidebar role="psychologist" expanded />, "/testing?tab=results");
  const restored = screen.getByRole("button", { name: "Тестування" });
  expect(restored.getAttribute("aria-expanded")).toBe("true");
  await user.click(restored);
  expect(restored.getAttribute("aria-expanded")).toBe("false");
});

it("keeps process links in place during profile checks and applies a revoked rollout", async () => {
  const user = userEvent.setup();
  vi.stubGlobal("localStorage", { getItem: () => null });
  const profile = { id: "psychologist", workspace_processes: true };
  let finishCheck;
  users.me.mockResolvedValueOnce(profile).mockImplementationOnce(() => new Promise((resolve) => { finishCheck = resolve; }));
  const router = mount(<Sidebar currentUser={profile} role="psychologist" expanded />);
  const directions = screen.getByRole("button", { name: "Напрями роботи" });
  await user.click(directions);
  expect(Array.from(document.querySelectorAll(".nav-flyout a"), (item) => item.textContent))
    .toEqual(["Справи ППВ", "Облік ППсП", "Адаптація"]);
  const planning = screen.getByRole("link", { name: "Планування" });
  await user.click(planning);
  expect(router.state.location.pathname).toBe("/planning");
  expect(screen.getByRole("button", { name: "Напрями роботи" })).toBe(directions);
  expect(directions.getAttribute("aria-expanded")).toBe("true");
  expect(planning.getAttribute("aria-current")).toBe("page");
  await waitFor(() => expect(finishCheck).toBeTypeOf("function"));
  finishCheck({ ...profile, workspace_processes: false });
  await screen.findByRole("button", { name: "Планування" });
  expect(screen.queryByRole("button", { name: "Напрями роботи" })).toBeNull();
});

it("keeps the verified workspace mounted through query changes but verifies a new route", async () => {
  const profile = { id: "psychologist", workspace_processes: true };
  const user = userEvent.setup();
  vi.stubGlobal("localStorage", { getItem: () => null });
  let finishCheck;
  users.me.mockResolvedValueOnce(profile).mockImplementationOnce(() => new Promise((resolve) => { finishCheck = resolve; }));
  function Workspace() {
    const pilot = useProcessWorkspace(profile);
    const navigate = useNavigate();
    if (pilot === null) return <p>Loading workspace</p>;
    return <><button onClick={() => navigate("/?view=week", { replace: true })}>Week</button>
      <button onClick={() => navigate("/planning")}>Planning</button><span>{pilot ? "Verified workspace" : "Basic workspace"}</span></>;
  }
  mount(<Workspace />);
  await screen.findByText("Verified workspace");
  const week = screen.getByRole("button", { name: "Week" });
  await user.click(week);
  expect(screen.getByRole("button", { name: "Week" })).toBe(week);
  expect(users.me).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole("button", { name: "Planning" }));
  expect(screen.getByText("Loading workspace")).toBeTruthy();
  await waitFor(() => expect(finishCheck).toBeTypeOf("function"));
  finishCheck({ ...profile, workspace_processes: false });
  await screen.findByText("Basic workspace");
});

it("shares the authenticated route check even with a late mounted page and still checks the next route and focus", async () => {
  const profile = { id: "psychologist", workspace_processes: true };
  const user = userEvent.setup();
  vi.stubGlobal("localStorage", { getItem: () => null });
  let finishCheck;
  users.me.mockReset().mockImplementationOnce(() => new Promise(resolve => { finishCheck = resolve; }))
    .mockResolvedValueOnce({ ...profile, workspace_processes: false });

  function Page({ label }) {
    const pilot = useProcessWorkspace(profile);
    return <p>{label}: {pilot === null ? "checking" : pilot ? "enabled" : "basic"}</p>;
  }
  function Workspace() {
    const verified = useProcessWorkspace(profile, { withVerification: true, initialVerified: true });
    const navigate = useNavigate();
    const [late, setLate] = useState(false);
    return <ProcessWorkspaceContext.Provider value={{ id: profile.id, ...verified }}>
      <button onClick={() => navigate("/planning")}>Planning</button>
      <button onClick={() => setLate(true)}>Open child</button>
      <Page label="Page" />
      {late && <Page label="Child" />}
    </ProcessWorkspaceContext.Provider>;
  }
  mount(<Workspace />);
  expect(screen.getByText("Page: enabled")).toBeTruthy();
  expect(users.me).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Planning" }));
  expect(screen.getByText("Page: checking")).toBeTruthy();
  await waitFor(() => expect(finishCheck).toBeTypeOf("function"));
  finishCheck(profile);
  await screen.findByText("Page: enabled");
  await user.click(screen.getByRole("button", { name: "Open child" }));
  expect(screen.getByText("Child: enabled")).toBeTruthy();
  expect(users.me).toHaveBeenCalledTimes(1);
  window.dispatchEvent(new Event("focus"));
  await screen.findByText("Page: basic");
  expect(screen.getByText("Child: basic")).toBeTruthy();
  expect(users.me).toHaveBeenCalledTimes(2);
});

it("propagates a revoked staff role for the same account even when process access is unchanged", async () => {
  const profile = { id: "admin", role: "admin", can_manage_staff: true, workspace_processes: true };
  const revoked = { ...profile, role: "psychologist", can_manage_staff: false };
  const onProfile = vi.fn();
  users.me.mockReset().mockResolvedValueOnce(revoked)
    .mockRejectedValueOnce(Object.assign(new Error("Denied"), { status: 403 }));
  function Workspace() {
    useProcessWorkspace(profile, { initialVerified: true, onProfile });
    return null;
  }
  mount(<Workspace />);
  window.dispatchEvent(new Event("focus"));
  await waitFor(() => expect(onProfile).toHaveBeenCalledWith(revoked));
  window.dispatchEvent(new Event("focus"));
  await waitFor(() => expect(onProfile).toHaveBeenLastCalledWith(null));
});

it("ends staff access on a respondent profile even with the same id and process flag", async () => {
  const profile = { id: "admin", role: "admin", workspace_processes: true };
  users.me.mockResolvedValueOnce({ ...profile, role: "respondent" });
  const onProfile = vi.fn();
  function Workspace() {
    const allowed = useProcessWorkspace(profile, { initialVerified: true, onProfile });
    return allowed ? "Staff" : "Denied";
  }
  mount(<Workspace />);
  expect(screen.getByText("Staff")).toBeTruthy();
  window.dispatchEvent(new Event("focus"));
  await screen.findByText("Denied");
  expect(onProfile).toHaveBeenCalledWith(null);
});

it("loads every results page and preserves archived manual methods", async () => {
  const all = Array.from({ length: 201 }, (_, i) => ({
    ...manual,
    id: "r" + i,
  }));
  const list = vi.fn(async ({ page }) => ({
    total: all.length,
    items: all.slice((page - 1) * 100, page * 100),
  }));
  const records = await loadRespondentResults(list, "p");
  expect(records).toHaveLength(201);
  expect(list).toHaveBeenCalledTimes(3);
  expect(records[0].methodic.is_active).toBe(false);
  expect(
    reportRecords([manual, electronic], {
      from: "2026-11-16",
      to: "2026-11-16",
      activity: "adaptation",
    }),
  ).toEqual([electronic]);
});
it("rejects partial or mismatched-person results rather than printing an incomplete report", async () => {
  await expect(
    loadRespondentResults(
      vi.fn().mockResolvedValue({ items: [manual], total: 2 }),
      "p",
    ),
  ).rejects.toThrow("повний перелік");
  await expect(
    loadRespondentResults(
      vi.fn().mockResolvedValue({ items: [manual], total: 1 }),
      "other",
    ),
  ).rejects.toThrow("повний перелік");
  const list = vi
    .fn()
    .mockResolvedValueOnce({
      items: Array.from({ length: 100 }, (_, i) => ({
        ...manual,
        id: "r" + i,
      })),
      total: 101,
    })
    .mockRejectedValueOnce(new Error("Збій сторінки"));
  await expect(loadRespondentResults(list, "p")).rejects.toThrow(
    "Збій сторінки",
  );
});
it("keeps zero values, unavailable norms, source limitations and the saved clinician conclusion", () => {
  mount(
    <>
      <ReportRecord record={manual} />
      <ReportRecord record={electronic} detail={detail} />
    </>,
  );
  expect(screen.getAllByText("0").length).toBeGreaterThan(0);
  expect(screen.getByText(/ММ: 0; Mf: 3/)).toBeTruthy();
  expect(screen.getByText("Відповідність ключа не підтверджено")).toBeTruthy();
  expect(screen.getByText("Збережений висновок")).toBeTruthy();
  expect(screen.getByText("Зауваження джерела")).toBeTruthy();
  expect(screen.queryByText(/a{64}/)).toBeNull();
});
it("waits for all automatic results before enabling print and passes a return link", async () => {
  let resolve;
  questionnaires.detail.mockReturnValue(
    new Promise((r) => {
      resolve = r;
    }),
  );
  const user = userEvent.setup();
  mount(<RespondentReportPage />, "/respondents/p/report");
  await waitFor(() => expect(questionnaires.detail).toHaveBeenCalledWith("a2"));
  await user.click(screen.getByRole("button", { name: "Підготувати до друку" }));
  const print = screen.getByRole("button", { name: "Друк / PDF" });
  expect(print.disabled).toBe(true);
  await user.click(screen.getByRole("button", { name: "Вибрати всі" }));
  expect(print.disabled).toBe(true);
  resolve(detail);
  await waitFor(() => expect(print.disabled).toBe(false));
  expect(document.querySelectorAll(".respondent-report-record")).toHaveLength(2);
  await user.click(print);
  await waitFor(() => expect(window.print).toHaveBeenCalledOnce());
});
it("shows a failed result load without offering a partial PDF", async () => {
  questionnaires.detail.mockRejectedValue(
    new Error("Немає доступу до результату"),
  );
  mount(<RespondentReportPage />, "/respondents/p/report");
  await screen.findByRole("alert");
  expect(screen.queryByRole("button", { name: "Друк / PDF" })).toBeNull();
  expect(document.querySelectorAll(".respondent-report-record")).toHaveLength(0);
});

it("keeps checked records on the return route and removes selections outside the new direction", async () => {
  const user = userEvent.setup();
  const router = mount(<RespondentReportPage />, "/respondents/p/report");
  await screen.findByText("Архівна ручна методика");
  await user.click(screen.getByRole("button", { name: "Підготувати до друку" }));
  expect(screen.getAllByRole("checkbox").every((el) => !el.checked)).toBe(true);
  await user.click(screen.getByRole("button", { name: "Вибрати всі" }));
  await user.selectOptions(screen.getByLabelText("Напрям роботи"), "adaptation");
  await waitFor(() => expect(screen.getAllByRole("checkbox")).toHaveLength(1));
  expect(router.state.location.state.reportPrint.picked).toEqual(["r2"]);
  const source = await screen.findByRole("link", { name: "Відкрити результат" });
  await user.click(source);
  await screen.findByRole("heading", { name: "Результат тестування" });
  expect(router.state.location.pathname).toBe("/questionnaires/a2");
  expect(router.state.location.state.returnState.reportPrint.picked).toEqual(["r2"]);
  expect(router.state.location.state.fromReport).toBe(true);
});

it("preserves rapid changes to different selections and prints exactly those results", async () => {
  const entries = Array.from({ length: 6 }, (_, i) => ({
    ...manual, id: `rapid-${i}`, methodic: { id: `m-${i}`, name: `Методика ${i}` },
  }));
  testing.listResults.mockResolvedValue({ items: entries, total: entries.length });
  const user = userEvent.setup();
  const router = mount(<RespondentReportPage />, "/respondents/p/report");
  await screen.findByText("Методика 0");
  await user.click(screen.getByRole("button", { name: "Підготувати до друку" }));
  const boxes = await screen.findAllByRole("checkbox");
  act(() => {
    for (const box of boxes) fireEvent.click(box);
  });
  await waitFor(() => expect(boxes.every((box) => box.checked)).toBe(true));
  expect(new Set(router.state.location.state.reportPrint.picked)).toEqual(new Set(entries.map((r) => r.id)));
  await waitFor(() => expect(screen.getByRole("button", { name: "Друк / PDF" }).disabled).toBe(false));
  await user.click(screen.getByRole("button", { name: "Друк / PDF" }));
  await waitFor(() => expect(window.print).toHaveBeenCalledOnce());
  expect(document.querySelectorAll(".respondent-report-record")).toHaveLength(6);
});

it("withdraws the selection and the person on a refusal during the final print check", async () => {
  const user = userEvent.setup();
  const revoke = vi.fn();
  mount(<RespondentReportPage onAccessDenied={revoke} />, "/respondents/p/report");
  await screen.findByText("Архівна ручна методика");
  await user.click(screen.getByRole("button", { name: "Підготувати до друку" }));
  await user.click(screen.getByRole("checkbox", { name: /Архівна ручна методика/ }));
  const print = screen.getByRole("button", { name: "Друк / PDF" });
  await waitFor(() => expect(print.disabled).toBe(false));
  testing.listResults.mockRejectedValueOnce(Object.assign(new Error("Відмовлено"), { status: 403 }));
  await user.click(print);
  await screen.findByRole("alert");
  expect(revoke).toHaveBeenCalledOnce();
  expect(window.print).not.toHaveBeenCalled();
  expect(print.disabled).toBe(true);
  expect(document.querySelector(".respondent-report-heading h2, .report-pick, .respondent-report-record")).toBeNull();
});

it("requires a fresh preview if a selected source changes just before printing", async () => {
  const user = userEvent.setup();
  mount(<RespondentReportPage />, "/respondents/p/report");
  await screen.findByText("Архівна ручна методика");
  await user.click(screen.getByRole("button", { name: "Підготувати до друку" }));
  await user.click(screen.getByRole("checkbox", { name: /Архівна ручна методика/ }));
  const print = screen.getByRole("button", { name: "Друк / PDF" });
  await waitFor(() => expect(print.disabled).toBe(false));
  testing.listResults.mockResolvedValue({ items: [{ ...manual, notes: "Уточнено" }, electronic], total: 2 });
  await user.click(print);
  await screen.findByText(/Перевірте оновлений склад/);
  expect(window.print).not.toHaveBeenCalled();
  await screen.findByText("Уточнено");
});
