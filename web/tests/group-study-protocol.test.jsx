import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { groupStudies } from "../src/api/index.js";
import GroupStudyProtocol from "../src/components/GroupStudyProtocol.jsx";

vi.mock("../src/api/index.js", () => ({
  groupStudies: { list: vi.fn(), save: vi.fn() },
}));
afterEach(cleanup);

it("accepts a draft and focuses the first missing final field while keeping the entered values", async () => {
  groupStudies.list.mockResolvedValue([]);
  groupStudies.save.mockImplementation(async (_, body) => ({
    ...body,
    revision: 1,
    accepted: 0,
  }));
  const user = userEvent.setup();
  render(
    <GroupStudyProtocol
      event={{
        id: "group",
        date: "2026-03-05",
        target_unit: "Навчальна група",
      }}
    />,
  );
  await user.click(screen.getByText("Групові дослідження"));
  await user.type(
    await screen.findByLabelText(/Підстава проведення/),
    "Навчальний план",
  );
  await user.click(screen.getByRole("button", { name: "Зберегти чернетку" }));
  await screen.findByText("Чернетку збережено");
  const finalize = screen.getByRole("button", {
    name: "Завершити й зафіксувати",
  });
  await user.click(finalize);
  const approved = screen.getByLabelText(/Ким затверджено/);
  expect(document.activeElement).toBe(approved);
  expect(approved.getAttribute("aria-invalid")).toBe("true");
  await user.type(approved, "Навчальний керівник");
  await user.click(finalize);
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByLabelText(/Чисельність за списком/),
    ),
  );
  await user.type(document.activeElement, "0");
  await user.click(finalize);
  expect(document.activeElement).toBe(
    screen.getByLabelText(/Висновок психолога/),
  );
  expect(approved.value).toBe("Навчальний керівник");
  expect(groupStudies.save).toHaveBeenCalledTimes(1);
});
