import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import TaskForm from "../src/components/TaskForm.jsx";
import TasksPage from "../src/pages/Tasks.jsx";
import { tasks } from "../src/api/index.js";

vi.mock("../src/api/index.js", () => ({
  tasks: { worklist: vi.fn(), list: vi.fn(), get: vi.fn(), update: vi.fn(), comments: vi.fn() },
  events: { list: vi.fn(async () => ({ items: [], total: 0 })) },
  users: {},
}));

const user = { id: "worker", username: "worker", role: "psychologist" };
const task = {
  id: "first",
  title: "Узгодити час",
  description: "",
  status: "assigned",
  deadline: "2027-01-15T15:30:00Z",
  created_by: user,
  assignees: [{ user }],
  priority: "medium",
  subtasks: [],
  can_review: false,
};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("preserves the Kyiv deadline during edits and sends null when it is cleared", async () => {
  tasks.get.mockResolvedValue(task);
  tasks.comments.mockResolvedValue([]);
  tasks.update.mockImplementation(async (_, changes) => ({
    ...task,
    ...changes,
  }));
  render(<TaskForm taskId={task.id} currentUser={user} onSaved={() => {}} />);
  const deadlineDay = await screen.findByLabelText("Дата");
  expect(deadlineDay.value).toBe("15.01.2027");
  expect(screen.getByLabelText("Час").value).toBe("17:30");
  fireEvent.change(screen.getByLabelText("Опис"), {
    target: { value: "Погоджено" },
  });
  fireEvent.change(deadlineDay, { target: { value: "31.02.2027" } });
  fireEvent.blur(deadlineDay);
  fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));
  expect(tasks.update).not.toHaveBeenCalled();
  fireEvent.change(deadlineDay, { target: { value: "15.01.2027" } });
  fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));
  await waitFor(() =>
    expect(tasks.update).toHaveBeenCalledWith(task.id, {
      description: "Погоджено",
    }),
  );
  await screen.findByText("Зміни збережено");
  fireEvent.change(deadlineDay, { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));
  await waitFor(() =>
    expect(tasks.update).toHaveBeenLastCalledWith(task.id, { deadline: null }),
  );
});

it("shows an assigned step in My tasks even when the parent belongs to someone else", async () => {
  vi.stubGlobal("localStorage", { getItem: () => "list", setItem: () => {} });
  tasks.worklist.mockImplementation(async ({ group }) => ({
    items: group === "mine"
      ? [{ ...task, id: "child", parent_task_id: task.id, title: "Підготувати матеріали" }]
      : [{ ...task, assignees: [] }],
    total: 1, page: 1, page_size: 15, groups: { all: 1, mine: 1, active: 1, overdue: 0 }, statuses: { assigned: 1 },
  }));
  render(<MemoryRouter><TasksPage currentUser={user} onOpenTask={() => {}} /></MemoryRouter>);
  await screen.findByText(task.title);
  expect(screen.queryByText("Підготувати матеріали")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /^Мої/ }));
  await screen.findByText("Підготувати матеріали");
  expect(screen.queryByText(task.title)).toBeNull();
});
