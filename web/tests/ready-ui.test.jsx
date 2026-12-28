import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  render,
  screen,
  within,
  waitFor,
  fireEvent,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import UiImprovementsProvider from "../src/components/UiImprovementsProvider.jsx";
import AdaptiveDrawer from "../src/components/AdaptiveDrawer.jsx";
import DateField from "../src/components/DateField.jsx";
import ConfirmDialog from "../src/components/ConfirmDialog.jsx";
import ReadyDataTable from "../src/components/ReadyDataTable.jsx";
import DossierDynamics from "../src/components/DossierDynamics.jsx";
import useOverlayAccessibility from "../src/hooks/useOverlayAccessibility.js";
import useListView from "../src/hooks/useListView.js";
import { useUiFeatures } from "../src/lib/ui-features.js";
import {
  calendarEvent,
  inclusiveRangeEnd,
  kyivCalendarDay,
  loadCalendarEvents,
} from "../src/lib/planning-calendar.js";
import { parseDateInput } from "../src/lib/date-input.js";
import PlanningPage from "../src/pages/Planning.jsx";
import { events, questionnaires } from "../src/api/index.js";

vi.mock("../src/api/index.js", () => ({
  events: { list: vi.fn() },
  users: { list: vi.fn() },
  questionnaires: { dynamics: vi.fn() },
}));
beforeEach(() => {
  const values = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    })),
  );
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function Flags() {
  const { features } = useUiFeatures();
  return <output data-testid="flags">{JSON.stringify(features)}</output>;
}
const wrap = (children, props = {}) => (
  <UiImprovementsProvider {...props}>
    {children}
  </UiImprovementsProvider>
);

it("uses the project component configuration with old browser overrides present", () => {
  localStorage.setItem("psy_ui_improvements_v1", '{"calendar":false,"components":false}');
  const { rerender } = render(wrap(<Flags />));
  const read = () => JSON.parse(screen.getByTestId("flags").textContent);
  expect(read()).toMatchObject({ components: true, tables: true, calendar: true, charts: true });
  rerender(wrap(<Flags />, {
    availability: { components: true, tables: true, calendar: false, charts: true },
  }));
  expect(read()).toMatchObject({ components: true, calendar: false });
});

it("uses the Mantine assignment drawer without changing the form payload", async () => {
  const saved = vi.fn();
  render(
    wrap(
      <AdaptiveDrawer title="Призначити тестування" onClose={() => {}}>
        <form
          aria-label="Призначення"
          onSubmit={(event) => {
            event.preventDefault();
            saved(Object.fromEntries(new FormData(event.currentTarget)));
          }}
        >
          <input name="version_id" defaultValue="original-version" />
          <input name="norm_group" defaultValue="male" />
          <button>Призначити</button>
        </form>
      </AdaptiveDrawer>,
    ),
  );
  fireEvent.submit(screen.getByRole("form", { name: "Призначення" }));
  expect(saved).toHaveBeenCalledWith({
    version_id: "original-version",
    norm_group: "male",
  });
  expect(
    screen.getByRole("dialog", { name: "Призначити тестування" }),
  ).toBeTruthy();
});

it("consumes Escape in a discard confirmation without closing its underlying drawer", async () => {
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{ width: 1, height: 1 }]);
  const close = vi.fn(), cancel = vi.fn();
  function Draft() {
    useOverlayAccessibility();
    return (
      <AdaptiveDrawer title="Додати тему" onClose={close}>
        <ConfirmDialog title="Є незбережені зміни" cancelText="Продовжити редагування"
          onCancel={cancel} onConfirm={() => {}} />
      </AdaptiveDrawer>
    );
  }
  render(wrap(<Draft />));
  const resume = await screen.findByRole("button", { name: "Продовжити редагування" });
  resume.focus();
  await userEvent.keyboard("{Escape}");
  expect(cancel).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
});

function DateHarness() {
  useOverlayAccessibility();
  const [open, setOpen] = useState(true),
    [date, setDate] = useState("2026-11-16");
  return (
    <>
      <output data-testid="date">{date}</output>
      {open && (
        <ConfirmDialog
          title="Форма з датою"
          onCancel={() => setOpen(false)}
          onConfirm={() => {}}
        >
          <label>
            Дата
            <DateField value={date} onChange={setDate} />
          </label>
        </ConfirmDialog>
      )}
    </>
  );
}
it("opens the ready date picker and consumes Escape before the parent legacy form", async () => {
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(() => [
    { width: 1, height: 1 },
  ]);
  const user = userEvent.setup();
  render(wrap(<DateHarness />));
  await user.click(
    await screen.findByRole("button", { name: "Відкрити календар" }),
  );
  await waitFor(() =>
    expect(
      document.querySelector('.ready-date-field[data-calendar-open="true"]'),
    ).toBeTruthy(),
  );
  await user.keyboard("{Escape}");
  expect(screen.getByRole("dialog", { name: "Форма з датою" })).toBeTruthy();
  expect(
    document.querySelector('.ready-date-field[data-calendar-open="true"]'),
  ).toBeNull();
  expect(screen.getByTestId("date").textContent).toBe("2026-11-16");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("preserves legacy date formats, date-only values and rejects impossible dates", () => {
  expect(parseDateInput("05.07.2026")).toBe("2026-07-05");
  expect(parseDateInput("050726")).toBe("2026-07-05");
  expect(parseDateInput("2026-07-05")).toBe("2026-07-05");
  expect(parseDateInput("31.02.2026")).toBeNull();
  expect(parseDateInput("00.01.2026")).toBeNull();
});

it("hides only optional table columns, keeps zero values, and restores the complete view", async () => {
  const user = userEvent.setup();
  const data = [{ id: "record", name: "Людина", score: 0 }];
  render(
    <ReadyDataTable
      id="test"
      caption="Записи"
      data={data}
      columns={[
        {
          id: "name",
          header: "Людина",
          enableHiding: false,
          cell: ({ row }) => row.original.name,
        },
        {
          id: "score",
          header: "Показник",
          cell: ({ row }) => row.original.score,
        },
      ]}
    />,
  );
  const table = screen.getByRole("table");
  expect(within(table).getByRole("cell", { name: "0" })).toBeTruthy();
  await user.click(screen.getByText("Колонки"));
  expect(screen.getByRole("checkbox", { name: "Людина" }).disabled).toBe(true);
  await user.click(screen.getByRole("checkbox", { name: "Показник" }));
  expect(
    within(table).queryByRole("columnheader", { name: "Показник" }),
  ).toBeNull();
  await user.click(screen.getByRole("button", { name: "Відновити колонки" }));
  expect(within(table).getByRole("cell", { name: "0" })).toBeTruthy();
  await user.click(screen.getByRole("checkbox", { name: "Показник" }));
  await user.keyboard("{Escape}");
  expect(document.querySelector(".ready-columns").open).toBe(false);
  expect(data).toEqual([{ id: "record", name: "Людина", score: 0 }]);
});

function ListHarness() {
  const [view, setView] = useListView("", { q: "", page: 1 });
  const location = useLocation(),
    navigate = useNavigate();
  return (
    <>
      <output data-testid="view">{JSON.stringify(view)}</output>
      <output data-testid="url">{location.search}</output>
      <button
        onClick={() => {
          const next = new URLSearchParams(location.search);
          next.set("dossier", "person");
          navigate(`?${next}`);
        }}
      >
        Досьє
      </button>
      <button onClick={() => setView({ q: "новий", page: 1 })}>Пошук</button>
    </>
  );
}
it("keeps the page and search when opening a dossier and resets the page only on a new search", async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={["/respondents?q=Коваль&page=3"]}>
      <ListHarness />
    </MemoryRouter>,
  );
  expect(JSON.parse(screen.getByTestId("view").textContent)).toEqual({
    q: "Коваль",
    page: 3,
  });
  await user.click(screen.getByRole("button", { name: "Досьє" }));
  expect(JSON.parse(screen.getByTestId("view").textContent).page).toBe(3);
  await user.click(screen.getByRole("button", { name: "Пошук" }));
  expect(JSON.parse(screen.getByTestId("view").textContent)).toEqual({
    q: "новий",
    page: 1,
  });
  expect(screen.getByTestId("url").textContent).toContain("dossier=person");
});

it("loads every calendar page and reports a failed later page instead of a partial calendar", async () => {
  const rows = Array.from({ length: 201 }, (_, i) => ({ id: String(i) }));
  const list = vi.fn(async ({ page }) => ({
    items: rows.slice((page - 1) * 100, page * 100),
    total: 201,
  }));
  expect(await loadCalendarEvents(list, { date__gte: "2026-11-01" })).toEqual(
    rows,
  );
  expect(list).toHaveBeenCalledTimes(3);
  expect(list).toHaveBeenLastCalledWith({
    date__gte: "2026-11-01",
    page: 3,
    page_size: 100,
  });
  await expect(
    loadCalendarEvents(async ({ page }) => {
      if (page === 2) throw new Error("network");
      return { items: rows.slice(0, 100), total: 201 };
    }, {}),
  ).rejects.toThrow("network");
});

it("keeps a saved event reachable with an unrelated search and restores its list on return", async () => {
  const user = userEvent.setup();
  events.list.mockResolvedValue({ items: [], total: 0 });
  const start = { pathname: "/planning", state: { planningView: {
    legacy: true, search: "інша зустріч", period: { from: "2027-01-05", to: "2027-01-08" },
  } } };
  const open = vi.fn();
  const ui = (entry) => wrap(<MemoryRouter initialEntries={[entry]}>
    <PlanningPage onOpenEvent={open} onNewEvent={() => {}} />
    <LocationState />
  </MemoryRouter>, { availability: { components: false, calendar: false } });
  function LocationState() {
    return <output data-testid="planning-state">{JSON.stringify(useLocation().state)}</output>;
  }

  const first = render(ui(start));
  await act(() => window.__planningReload({ id: "new", date: "2027-01-10", status: "draft" }));
  await waitFor(() => expect(events.list).toHaveBeenLastCalledWith(expect.objectContaining({
    date__gte: "2027-01-10", date__lte: "2027-01-10", statuses: ["planned", "draft"], search: "інша зустріч",
  })));
  await user.click(screen.getByRole("button", { name: "Відкрити захід" }));
  expect(open).toHaveBeenCalledWith("new", undefined);
  const state = JSON.parse(screen.getByTestId("planning-state").textContent);
  first.unmount();
  render(ui({ pathname: "/planning", state }));
  expect(screen.getByLabelText("Пошук").value).toBe("інша зустріч");
  expect(screen.getByLabelText("Від").value).toBe("10.01.2027");
  expect(screen.getByRole("button", { name: /^Чернетка/, pressed: true })).toBeTruthy();
});

it("debounces calendar typing but sends a status change immediately with the settled search", async () => {
  vi.useFakeTimers();
  try {
    events.list.mockResolvedValue({ items: [], total: 0 });
    render(wrap(<MemoryRouter initialEntries={["/planning"]}>
      <PlanningPage onOpenEvent={vi.fn()} onNewEvent={vi.fn()} />
    </MemoryRouter>, { availability: { components: false, calendar: false } }));
    const advance = (ms) => act(async () => vi.advanceTimersByTimeAsync(ms));
    await advance(1);
    expect(events.list).toHaveBeenCalledTimes(1);
    const search = screen.getByLabelText("Пошук");
    fireEvent.change(search, { target: { value: "Пла" } });
    await advance(100);
    fireEvent.change(search, { target: { value: "План" } });
    await advance(249);
    expect(events.list).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".filter-wait-status")).toBeNull();
    await advance(1);
    await advance(1);
    expect(events.list).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: /^Чернетка/ }));
    await advance(1);
    expect(events.list).toHaveBeenCalledTimes(3);
    expect(events.list).toHaveBeenLastCalledWith(expect.objectContaining({
      search: "План", statuses: ["planned", "draft"],
    }));
    expect(screen.getByRole("button", { name: /Статус · вибрано 2 з 6/ }).textContent)
      .toContain("Чернетка, Заплановано");
    await advance(300);
    expect(events.list).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
});

it("filters group studies in place and widens an empty search without losing unit or dates", async () => {
  const user = userEvent.setup();
  events.list.mockResolvedValue({ items: [], total: 0 });
  const entry = {
    pathname: "/planning",
    search: "?activity=recovery&unit=Демо",
    state: { planningView: { period: { from: "2027-01-05", to: "2027-01-08" } } },
  };
  render(wrap(<MemoryRouter initialEntries={[entry]}>
    <PlanningPage onOpenEvent={vi.fn()} onNewEvent={vi.fn()} />
  </MemoryRouter>, { availability: { components: false, calendar: false } }));
  const preset = screen.getByRole("button", { name: "Дослідження підрозділів" });
  await user.click(preset);
  const sharedFilters = { date__gte: "2027-01-05", date__lte: "2027-01-08", unit: "Демо", object_kind: "group", activity_types: ["screening", "spd"] };
  await waitFor(() => expect(events.list).toHaveBeenLastCalledWith(expect.objectContaining({ ...sharedFilters, statuses: ["planned"] })));
  await user.click(await screen.findByRole("button", { name: "Показати всі статуси" }));
  await waitFor(() => expect(events.list).toHaveBeenLastCalledWith(expect.objectContaining({ ...sharedFilters, statuses: [] })));
  await user.click(preset);
  await waitFor(() => {
    const [query] = events.list.mock.lastCall;
    expect(query).toMatchObject({ unit: "Демо", statuses: [], object_kind: undefined });
    expect(query).not.toHaveProperty("activity_types");
  });
});

it("asks to reload if calendar pages overlap or no longer describe the same period", async () => {
  const first = Array.from({ length: 100 }, (_, id) => ({ id }));
  for (const later of [
    { total: 101, items: [{ id: 1 }] },
    { total: 101, items: [] },
    { total: 102, items: [{ id: 100 }] },
  ]) {
    const list = async ({ page }) => page === 1 ? { total: 101, items: first } : later;
    await expect(loadCalendarEvents(list, {})).rejects.toThrow("Оновіть календар");
  }
});

it("uses the Kyiv calendar date for new events and date offsets across midnight", () => {
  const night = new Date("2026-12-31T22:15:00Z");
  expect(kyivCalendarDay(0, night)).toBe("2027-01-01");
  expect(kyivCalendarDay(-1, night)).toBe("2026-12-31");
  expect(kyivCalendarDay(1, new Date("2026-03-28T22:15:00Z"))).toBe("2026-03-30");
});

it("keeps calendar dates and local times without UTC shifting or inventing an end time", () => {
  const dateOnly = calendarEvent(
    { id: "a", date: "2026-10-25", status: "planned", start_time: null },
    "Бесіда",
  );
  expect(dateOnly.start).toBe("2026-10-25");
  expect(dateOnly.allDay).toBe(true);
  const timed = calendarEvent(
    {
      id: "b",
      date: "2026-10-25",
      status: "planned",
      start_time: "09:00:00",
      end_time: "10:00:00",
    },
    "Бесіда",
  );
  expect(timed.start).toBe("2026-10-25T09:00:00");
  expect(timed.end).toBe("2026-10-25T10:00:00");
  expect(inclusiveRangeEnd("2026-11-02T00:00:00+02:00")).toBe("2026-11-01");
  expect(
    calendarEvent({ ...timed.extendedProps.source, end_time: null }, "Бесіда")
      .end,
  ).toBeUndefined();
  expect(
    calendarEvent(
      {
        ...timed.extendedProps.source,
        start_time: "01:30:00",
        end_time: "02:00:00",
      },
      "Бесіда",
    ).start,
  ).toBe("2026-10-25T01:30:00");
});

it("compares only the same edition and norms, preserving zero, negative and unavailable values", async () => {
  const items = [
    {
      id: "new",
      version_id: "v1",
      norm_group: "male",
      title: "Методика",
      version: "1",
      submitted_at: "2026-11-16T10:00:00Z",
      scales: [
        { id: "A", label: "Шкала A", raw: 0, t: null },
        { id: "B", label: "Шкала B", raw: -2, t: 40 },
      ],
      validity: "indeterminate",
    },
    {
      id: "old",
      version_id: "v1",
      norm_group: "male",
      title: "Методика",
      version: "1",
      submitted_at: "2026-11-15T10:00:00Z",
      scales: [
        { id: "A", label: "Шкала A", raw: 2, t: 50 },
        { id: "B", label: "Шкала B", raw: 0, t: null },
      ],
      validity: "invalid",
    },
    {
      id: "other",
      version_id: "v2",
      norm_group: "male",
      title: "Методика",
      version: "2",
      submitted_at: "2026-11-16T10:00:00Z",
      scales: [{ id: "A", label: "Шкала A", raw: 999, t: 999 }],
      validity: "valid",
    },
  ];
  questionnaires.dynamics.mockResolvedValue({ items, limit: 100 });
  const original = JSON.stringify(items),
    user = userEvent.setup();
  render(
    wrap(
      <MemoryRouter>
        <DossierDynamics respondentId="person" />
      </MemoryRouter>,
    ),
  );
  await user.selectOptions(
    await screen.findByLabelText("Додаткова шкала"),
    "B",
  );
  const table = screen.getByRole("table");
  expect(within(table).getByRole("cell", { name: "-2" })).toBeTruthy();
  expect(within(table).queryByRole("cell", { name: "999" })).toBeNull();
  await user.selectOptions(screen.getByLabelText("Одиниці"), "t");
  expect(
    within(table).getAllByRole("cell", { name: "Недоступний" }),
  ).toHaveLength(2);
  expect(JSON.stringify(items)).toBe(original);
});

it("does not show another person's previous dynamics while the new dossier is loading", async () => {
  let finish;
  questionnaires.dynamics
    .mockReset()
    .mockResolvedValueOnce({
      limit: 100,
      items: [
        {
          id: "attempt",
          version_id: "version",
          title: "Стара методика",
          version: "1",
          submitted_at: "2026-11-16T10:00:00Z",
          scales: [{ id: "A", label: "Показник", raw: 7, t: null }],
        },
      ],
    })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
  const view = (id) =>
    wrap(
      <MemoryRouter>
        <DossierDynamics respondentId={id} />
      </MemoryRouter>,
    );
  const { rerender } = render(view("first"));
  await screen.findByRole("table");
  rerender(view("second"));
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.getByRole("status").textContent).toContain(
    "Завантаження динаміки",
  );
  finish({ items: [], limit: 100 });
  await screen.findByText("Динаміка з’явиться після тестування");
});

it.each([true, false])("preserves ISO form data, validation and reset with components=%s", async (components) => {
  const submitted = vi.fn();
  const ui = (
    <UiImprovementsProvider availability={{ components }}>
      <form aria-label="Дати" onSubmit={(e) => {
        e.preventDefault();
        submitted(Object.fromEntries(new FormData(e.currentTarget)));
      }}>
        <label>Дата документа
          <DateField name="issued" required defaultValue="2026-03-19" min="2026-03-15" max="2026-03-21" />
        </label>
        <button>Зберегти</button>
        <button type="reset">Скинути</button>
      </form>
    </UiImprovementsProvider>
  );
  render(ui);
  const input = screen.getByRole("textbox", { name: "Дата документа" });
  const button = screen.getByRole("button", { name: "Зберегти" });
  for (const invalid of ["", "31.02.2026", "14.03.2026", "22.03.2026"]) {
    fireEvent.change(input, { target: { value: invalid } });
    fireEvent.blur(input);
    fireEvent.click(button);
    expect(input.validity.valid).toBe(false);
    expect(submitted).not.toHaveBeenCalled();
  }
  fireEvent.change(input, { target: { value: "200326" } });
  fireEvent.blur(input);
  fireEvent.click(button);
  expect(submitted).toHaveBeenLastCalledWith({ issued: "2026-03-20" });
  fireEvent.click(screen.getByRole("button", { name: "Скинути" }));
  expect(input.value).toBe("19.03.2026");
  fireEvent.click(screen.getByRole("button", { name: "Відкрити календар" }));
  const today = await screen.findByRole("button", { name: "Сьогодні" });
  expect(today.disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Очистити" }));
  expect(input.value).toBe("");
  expect(input.validity.valid).toBe(false);
});
