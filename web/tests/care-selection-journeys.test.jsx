import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider, useParams } from "react-router-dom";
import { care, selection, users, workspace } from "../src/api/index.js";
import CareVisitPage from "../src/pages/CareVisit.jsx";
import CarePlanPage from "../src/pages/CarePlan.jsx";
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

it("returns from a revoked visit to its contact and preserves the original plan entry", async () => {
  const data = {
    id: "plan", respondent_id: "person", notes: { state: "active" },
    schedule: [
      { event_id: "first", staff: "Попередній психолог", released: true,
        can_open_visit: false },
      { event_id: "second", staff: "Другий психолог", can_open_visit: true },
    ],
  };
  vi.spyOn(care, "getPlan").mockResolvedValueOnce(data).mockResolvedValue({
    ...data, schedule: data.schedule.map((row) => ({ ...row, can_open_visit: false })),
  });
  vi.spyOn(care, "visit").mockRejectedValue(Object.assign(new Error("Прийом недоступний"), { status: 403 }));
  const origin = "/respondents/person?section=work";
  const returnState = { returnTo: "/workspace/caseload?q=Навчальний" };
  const router = createMemoryRouter([
    { path: "/care/plans/:id", element: <CarePlanPage /> },
    { path: "/care/visits/:id", element: <CareVisitPage currentUser={{ role: "psychologist" }} /> },
    { path: "*", element: <main>Повернення</main> },
  ], { initialEntries: [{ pathname: "/care/plans/plan", state: { returnTo: origin, returnState } }] });
  render(<RouterProvider router={router} />);
  expect((await screen.findByRole("link", { name: "Відкрити прийом" })).getAttribute("href"))
    .toBe("/care/visits/second");
  fireEvent.click(screen.getByRole("link", { name: "Відкрити прийом" }));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("link", { name: "До плану допомоги" }));
  await waitFor(() => expect(document.activeElement.textContent).toContain("Другий психолог"));
  expect(screen.queryByRole("link", { name: "Відкрити прийом" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "До картки" }));
  expect(router.state.location.pathname + router.state.location.search).toBe(origin);
  expect(router.state.location.state).toEqual(returnState);
});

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

it("keeps keyboard focus in the referral flow when selecting, changing, and cancelling", async () => {
  vi.spyOn(selection, "list").mockResolvedValue({ items: [], owners: [], can_create: true });
  vi.spyOn(selection, "pending").mockResolvedValue([]);
  const create = vi.spyOn(selection, "create");
  vi.spyOn(users, "list").mockResolvedValue({
    items: [{ id: "person", username: "training", last_name: "Навчальний", first_name: "Приклад" }],
    total: 1,
  });
  const keyboard = userEvent.setup();
  openPage("/selection", <CaseJournal />, "/selection");
  const openButton = await screen.findByRole("button", { name: "Зареєструвати справу" });
  openButton.focus();
  await keyboard.keyboard("{Enter}");
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Реєстрація направлення" }));
  const search = screen.getByRole("combobox", { name: "Респондент" });
  const save = screen.getByRole("button", { name: "Зберегти справу" });
  expect(save.disabled).toBe(true);
  await keyboard.tab();
  expect(document.activeElement).toBe(search);
  await keyboard.type(search, "Навчальний");
  await screen.findByRole("option", { name: "Навчальний Приклад (training)" });
  await keyboard.keyboard("{ArrowDown}{Enter}");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Змінити" }));
  expect(save.disabled).toBe(false);
  await keyboard.keyboard("{Enter}");
  await waitFor(() => {
    expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Респондент" }));
  });
  const cancel = screen.getByRole("button", { name: "Скасувати" });
  cancel.focus();
  await keyboard.keyboard("{Enter}");
  const close = await screen.findByRole("button", { name: "Закрити форму" });
  close.focus();
  await keyboard.keyboard("{Enter}");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Зареєструвати справу" }));
  expect(create).not.toHaveBeenCalled();
});

it("retries the same annual review after a lost response and separates the signed basis", async () => {
  const detail = {
    id: "case", respondent_id: "person", state: "paused", stage: 0, revision: 8,
    opened: "2026-01-01", can_write: true, can_review: true, review_only: true,
    referral: {}, consent: {}, history: [], files: [], materials: [],
    annual: { phase: "awaiting_decision", version: "seen", has_current: true, blocked: true },
  };
  vi.spyOn(selection, "read").mockResolvedValue(detail);
  vi.spyOn(workspace, "draft").mockResolvedValue({ version: 0, fields: {} });
  const submit = vi.spyOn(selection, "action")
    .mockRejectedValueOnce(new TypeError("Втрачено з’єднання"))
    .mockResolvedValueOnce({
      ...detail, revision: 9,
      annual: { ...detail.annual, phase: "awaiting_basis", review_outcome: "allow", has_basis_document: true },
      files: [{ id: "protocol", kind: "protocol", title: "Підписаний документ", issued: "2026-01-01" }],
    });
  openPage("/selection/:id", <CaseDetail />, "/selection/case");
  fireEvent.click(await screen.findByRole("button", { name: "Перевірити попередній висновок" }));
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Запис про процедуру" }));
  const decision = screen.getByLabelText("Рішення");
  expect(decision.value).toBe("");
  fireEvent.change(decision, { target: { value: "allow" } });
  fireEvent.click(screen.getByRole("button", { name: "Зберегти запис" }));
  fireEvent.click(await screen.findByRole("button", { name: "Повторити збереження" }));
  expect(submit.mock.calls[0][1]).toMatchObject({
    action: "annual_review", revision: 8, checked_version: "seen", review_outcome: "allow",
  });
  expect(submit.mock.calls[1]).toEqual(submit.mock.calls[0]);
  fireEvent.click(await screen.findByRole("button", { name: "Зафіксувати підставу повтору" }));
  expect(screen.getByLabelText("Дія").value).toBe("repeat_basis");
  expect(screen.getByRole("option", { name: /Підписаний документ/ })).toBeTruthy();
  expect(screen.queryByLabelText("Рішення")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Скасувати" }));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Зафіксувати підставу повтору" }));
});

it("disables previous journal rows, resets pagination and preserves location state", async () => {
  const row = { id: "case", referral: { number: "П-72" }, person: "Навчальний приклад",
    state: "open", phase: "awaiting_basis", stage: 0 };
  let resolve;
  const list = vi.spyOn(selection, "list")
    .mockResolvedValueOnce({ items: [row], owners: [], more: false, can_review_selection: true })
    .mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  vi.spyOn(selection, "pending").mockResolvedValue([]);
  const router = openPage("/selection", <CaseJournal />, {
    pathname: "/selection", search: "?review=mine&offset=25", state: { context: "journal" },
  });
  await screen.findByText("Очікує підписаного протоколу");
  fireEvent.change(screen.getByLabelText("Повторне ППВ"), { target: { value: "decision" } });
  await screen.findByText(/показано попередні дані/);
  expect(screen.getByText("Навчальний приклад").closest("[inert][aria-hidden=true]")).toBeTruthy();
  expect(screen.queryByRole("link", { name: /Навчальний приклад/ })).toBeNull();
  expect(router.state.location.search).toBe("?review=decision");
  expect(router.state.location.state).toEqual({ context: "journal" });
  expect(list.mock.calls[1][0]).toMatchObject({ review: "decision", offset: 0 });
  resolve({ items: [], owners: [], more: false, can_review_selection: true });
  await screen.findByText("Справ за цим відбором немає.");
});

it("gives a journal exit to an owner who opens a review link without review rights", async () => {
  vi.spyOn(selection, "list").mockImplementation(async ({ review }) => ({
    items: review ? [] : [{
      id: "case", referral: { number: "П-72" }, person: "Навчальний приклад",
      state: "open", phase: "awaiting_decision", stage: 0,
    }],
    owners: [], more: false, can_review_selection: false,
  }));
  vi.spyOn(selection, "pending").mockResolvedValue([]);
  const router = openPage("/selection", <CaseJournal />, "/selection?review=mine&offset=25");
  const exit = await screen.findByRole("button", { name: "Усі справи" });
  expect(screen.queryByLabelText("Повторне ППВ")).toBeNull();
  expect(screen.queryByText("Навчальний приклад")).toBeNull();
  fireEvent.click(exit);
  expect(router.state.location.search).toBe("");
  expect(await screen.findByText("Очікує рішення керівника")).toBeTruthy();
  expect(screen.queryByLabelText("Повторне ППВ")).toBeNull();
});


it("keeps the selected dossier return and retries exactly the same telephone registration", async () => {
  const person = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const returnTo = "/respondents/" + person + "?section=work";
  const returnState = { returnTo: "/respondents?q=Навчальний&page=2" };
  const list = vi.spyOn(selection, "list").mockResolvedValue({ items: [], owners: [], can_create: true });
  vi.spyOn(selection, "pending").mockResolvedValue([]);
  vi.spyOn(users, "get").mockResolvedValue({ id: person, username: "training", last_name: "Навчальний" });
  const put = vi.spyOn(selection, "create").mockRejectedValueOnce(new TypeError("network"))
    .mockResolvedValueOnce({ id: "case" });
  const router = openPage("/selection", <CaseJournal />, {
    pathname: "/selection",
    search: "?respondent=" + person + "&offset=25",
    state: { selectionPerson: person, returnTo, returnState },
  });
  expect(screen.getByRole("link", { name: "До картки респондента" }).getAttribute("href")).toBe(returnTo);
  fireEvent.click(await screen.findByRole("button", { name: "Зареєструвати справу" }));
  fireEvent.click(screen.getByRole("checkbox", { name: /телефон/ }));
  fireEvent.click(screen.getByRole("button", { name: "Зберегти справу" }));
  fireEvent.click(await screen.findByRole("button", { name: "Повторити збереження" }));
  await screen.findByText("Повернення");
  expect(put.mock.calls[0]).toEqual(put.mock.calls[1]);
  expect(put.mock.calls[0][1]).toMatchObject({ respondent_id: person, referral: { by_phone: true } });
  expect(list).toHaveBeenCalledWith(expect.objectContaining({ ordinary_only: true, respondent_id: person, state: "closed" }));
  expect(router.state.location.state).toMatchObject({
    journal: "/selection?respondent=" + person + "&offset=25",
    journalState: { returnTo, returnState },
  });
});
