import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import TaskForm from "../src/components/TaskForm.jsx";
import TasksPage from "../src/pages/Tasks.jsx";
import { tasks } from "../src/api/index.js";

vi.mock("../src/api/index.js", () => ({
  tasks: { list: vi.fn(), get: vi.fn(), update: vi.fn(), comments: vi.fn() },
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
  const time = await screen.findByLabelText("Строк виконання (Київ)");
  expect(time.value).toBe("2027-01-15T17:30");
  fireEvent.change(screen.getByLabelText("Опис"), {
    target: { value: "Погоджено" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));
  await waitFor(() =>
    expect(tasks.update).toHaveBeenCalledWith(task.id, {
      description: "Погоджено",
    }),
  );
  await screen.findByText("Зміни збережено");
  fireEvent.change(time, { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));
  await waitFor(() =>
    expect(tasks.update).toHaveBeenLastCalledWith(task.id, { deadline: null }),
  );
});

it("shows an assigned step in My tasks even when the parent belongs to someone else", async () => {
  vi.stubGlobal("localStorage", { getItem: () => "list", setItem: () => {} });
  tasks.list.mockResolvedValue({
    items: [
      { ...task, assignees: [] },
      {
        ...task,
        id: "child",
        parent_task_id: task.id,
        title: "Підготувати матеріали",
      },
    ],
    total_pages: 1,
  });
  render(<TasksPage currentUser={user} onOpenTask={() => {}} />);
  await screen.findByText(task.title);
  expect(screen.queryByText("Підготувати матеріали")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /^Мої/ }));
  await screen.findByText("Підготувати матеріали");
  expect(screen.queryByText(task.title)).toBeNull();
});
