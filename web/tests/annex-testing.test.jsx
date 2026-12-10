import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { questionnaires, workflow } from "../src/api/index.js";
import PaperAnswers from "../src/components/PaperAnswers.jsx";
import { WrittenAnswer } from "../src/components/QuestionInput.jsx";

vi.mock("../src/api/index.js", () => ({
  questionnaires: { catalog: vi.fn() },
  workflow: { preview: vi.fn() },
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("opens with no edition, keeps a paper zero when paging, and offers only published editions", async () => {
  questionnaires.catalog.mockResolvedValue([
    { id: "v", methodic_id: "m", status: "published", version: "A", total: 13 },
    { id: "hidden", methodic_id: "m", status: "draft" },
  ]);
  workflow.preview.mockImplementation(async (id, { page }) => ({
    id,
    items: [
      {
        id: String(page),
        text: "Пункт " + page,
        options: [
          { label: "Нуль", value: "0" },
          { label: "Один", value: "1" },
        ],
      },
    ],
  }));
  function Form() {
    const [value, setValue] = useState({ answers: {} });
    return <PaperAnswers methodicId="m" value={value} onChange={setValue} />;
  }
  const user = userEvent.setup();
  render(<Form />);
  const select = screen.getByRole("combobox", {
    name: "Редакція паперового бланка",
  });
  await screen.findByRole("option", { name: /A · 13/ });
  expect(select.options).toHaveLength(2);
  await user.selectOptions(select, "v");
  await user.selectOptions(
    await screen.findByRole("combobox", { name: "Пункт 1" }),
    "0",
  );
  await user.click(screen.getByRole("button", { name: "Наступні" }));
  await screen.findByRole("combobox", { name: "Пункт 2" });
  await user.click(screen.getByRole("button", { name: "Попередні" }));
  await waitFor(() =>
    expect(screen.getByRole("combobox", { name: "Пункт 1" }).value).toBe("0"),
  );
});

it("lets the respondent choose two different labeled points", async () => {
  const user = userEvent.setup();
  function Form() {
    const [value, setValue] = useState("");
    return (
      <WrittenAnswer
        question={{ kind: "points" }}
        value={value}
        onChange={setValue}
      />
    );
  }
  render(<Form />);
  const first = screen.getByRole("combobox", { name: "Перша точка" }),
    second = screen.getByRole("combobox", { name: "Друга точка" });
  await user.selectOptions(first, "13");
  expect(
    Array.from(second.options).find((o) => o.value === "13").disabled,
  ).toBe(true);
  await user.selectOptions(second, "2");
  expect(first.value).toBe("13");
  expect(second.value).toBe("2");
});
