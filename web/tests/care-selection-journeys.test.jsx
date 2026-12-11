import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useParams } from "react-router-dom";
import { care, selection, workspace } from "../src/api/index.js";
import CareVisitPage from "../src/pages/CareVisit.jsx";
import { CaseDetail, CaseJournal } from "../src/pages/SelectionCases.jsx";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function openPage(path, element, entry) {
  const router = createMemoryRouter(
    [{ path, element }, { path: "*", element: <main>Повернення</main> }],
    { initialEntries: [entry] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

function visitRecord(id) {
  return {
    event_id: id,
    respondent_id: "person",
    revision: 1,
    status: "confirmed",
    person: "Навчальний приклад",
    can_write: true,
    certificates: [],
    notes: { service: "consultation", basis: "", place: "" },
  };
}

it("requires an explicit participation decision for a new plan", async () => {
  vi.spyOn(care, "visit").mockResolvedValue(visitRecord("visit"));
  vi.spyOn(workspace, "draft").mockResolvedValue({ version: 0, fields: {} });
  openPage("/care/visits/:id", <CareVisitPage currentUser={{ role: "psychologist" }} />,
    "/care/visits/visit");
  fireEvent.click(await screen.findByRole("button", { name: "Створити план допомоги" }));
  const decision = screen.getByRole("combobox", { name: "Рішення щодо участі" });
  expect(decision.value).toBe("");
  expect(decision.validity.valueMissing).toBe(true);
  expect(screen.queryByRole("textbox", { name: "Цілі" })).toBeNull();
  fireEvent.change(decision, { target: { value: "given" } });
  expect(screen.getByRole("textbox", { name: "Цілі" }).required).toBe(true);
});

it.each([
  ["/respondents/person?section=history&kind=visit", false, "До картки респондента"],
  ["/planning", true, "До заходу"],
])("returns from the next contact through its original visit to %s", async (returnTo, fromEvent, label) => {
  vi.spyOn(care, "visit").mockImplementation(async (id) => ({
    ...visitRecord(id),
    next_id: id === "first" ? "second" : null,
  }));
  vi.spyOn(workspace, "draft").mockResolvedValue({ version: 0, fields: {} });
  const openEvent = vi.fn();
  function VisitRoute() {
    const { id } = useParams();
    return <CareVisitPage key={id} currentUser={{ role: "psychologist" }} onOpenEvent={openEvent} />;
  }
  const router = openPage("/care/visits/:id", <VisitRoute />, {
    pathname: "/care/visits/first", state: { returnTo, fromEvent },
  });
  fireEvent.click(await screen.findByRole("button", { name: "Відкрити наступний контакт" }));
  fireEvent.click(await screen.findByRole("button", { name: "До попереднього прийому" }));
  expect(router.state.location.pathname).toBe("/care/visits/first");
  fireEvent.click(await screen.findByRole("button", { name: label }));
  await screen.findByText("Повернення");
  expect(router.state.location.pathname + router.state.location.search).toBe(returnTo);
  if (fromEvent) expect(openEvent).toHaveBeenCalledWith("first");
});

it.each([
  [null, "Зафіксувати відмову", "Зафіксувати припинення участі"],
  ["consent", "Зафіксувати припинення участі", "Зафіксувати відмову"],
])("offers the applicable decision in a paused case with consent %s", async (decision, offered, unavailable) => {
  vi.spyOn(selection, "read").mockResolvedValue({
    id: "case", respondent_id: "person", state: "paused", stage: 0, can_write: true,
    referral: {}, consent: { decision }, history: [], files: [], materials: [],
  });
  vi.spyOn(workspace, "draft").mockResolvedValue({ version: 0, fields: {} });
  const returnTo = "/respondents/person?section=history&kind=case";
  const returnState = { returnTo: "/workspace/caseload?q=приклад" };
  const router = openPage("/selection/:id", <CaseDetail />, {
    pathname: "/selection/case", state: { returnTo, returnState },
  });
  fireEvent.click(await screen.findByRole("button", { name: "Внести запис" }));
  expect(screen.getByRole("option", { name: offered })).toBeTruthy();
  expect(screen.queryByRole("option", { name: unavailable })).toBeNull();
  fireEvent.click(screen.getByRole("link", { name: "До картки респондента" }));
  await screen.findByText("Повернення");
  const location = router.state.location;
  expect(location.pathname + location.search).toBe(returnTo);
  expect(location.state).toEqual(returnState);
});

it("confirms the registered number when the clerk finishes the last document", async () => {
  vi.spyOn(selection, "list").mockResolvedValue({ items: [], owners: [], total: 0 });
  vi.spyOn(selection, "pending").mockResolvedValue([{
    id: "file", kind: "signed_final", title: "Навчальна довідка",
    recipient: "Канцелярія", issued: "2026-01-01", can_write: true,
  }]);
  const register = vi.spyOn(selection, "register").mockResolvedValue({ id: "file" });
  openPage("/selection", <CaseJournal />, "/selection");
  fireEvent.click(await screen.findByRole("button", { name: /Навчальна довідка/ }));
  fireEvent.change(screen.getByLabelText("Реєстраційний номер"), {
    target: { value: "П-15" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Зареєструвати довідку" }));
  expect(await screen.findByText("Довідку зареєстровано за № П-15.")).toBeTruthy();
  expect(register).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button", { name: /Навчальна довідка/ })).toBeNull();
});
