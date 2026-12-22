import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import FilePicker from "../src/components/FilePicker.jsx";

afterEach(cleanup);

it("keeps the native named file input and resets the visible filename with the form", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<form>
    <label>Скан <FilePicker name="scan" aria-label="Скан" required accept="application/pdf" onChange={onChange} /></label>
    <button type="reset">Очистити</button>
  </form>);
  const input = screen.getByLabelText("Скан", { selector: "input" });
  expect(input.name).toBe("scan");
  expect(input.required).toBe(true);
  expect(input.checkValidity()).toBe(false);
  await user.tab();
  expect(document.activeElement).toBe(input);
  const file = new File(["PDF"], "Підписана довідка.pdf", { type: "application/pdf" });
  await user.upload(input, file);
  expect(input.files[0]).toBe(file);
  expect(onChange).toHaveBeenCalledOnce();
  expect(screen.getByText(file.name)).toBeTruthy();
  expect(screen.getByText("Змінити файл")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Очистити" }));
  await waitFor(() => expect(screen.getByText("Файл не обрано")).toBeTruthy());
});

it("shows the supplied filename and supports an independently disabled compact action", () => {
  const { rerender } = render(<FilePicker aria-label="Скан" filename="збережений.pdf" />);
  expect(screen.getByText("збережений.pdf")).toBeTruthy();
  rerender(<FilePicker compact action="Додати фото" aria-label="Фото респондента" disabled accept="image/png" />);
  expect(screen.getByText("Додати фото")).toBeTruthy();
  expect(screen.getByLabelText("Фото респондента").disabled).toBe(true);
  expect(screen.queryByText("збережений.pdf")).toBeNull();
});
