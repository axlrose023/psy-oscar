import FilterLoading from "../components/FilterLoading.jsx";
import StableResults from "../components/StableResults.jsx";
import { GuideSlot } from "../help/Guidance.jsx";
import useListView, { useDebouncedSearch, useReadKey } from "../hooks/useListView.js";
import { kyivDateTime } from "../lib/dates.js";
import {
  kyivCalendarDay,
  formatPlanningDate,
} from "../lib/planning-calendar.js";
import TaskRevisionDialog from "../components/TaskRevisionDialog.jsx";
import { initials, personLabel } from "../lib/people.js";
import { useState, useEffect, useCallback, useRef } from "react";
import { tasks as tasksApi } from "../api/index.js";
import { TASK_PRIORITIES, TASK_STATUSES } from "../data.js";
import Icon from "../components/Icon.jsx";

const KANBAN_COLS = TASK_STATUSES.map(({ value: id, label, color }) => ({
  id,
  label,
  color,
}));

function fmtDate(iso) {
  return iso ? formatPlanningDate(kyivDateTime(iso).slice(0, 10)) : "—";
}
function fmtDateShort(iso) {
  return fmtDate(iso).slice(0, 5);
}
function relDay(iso) {
  if (!iso) return "";
  const day = kyivDateTime(iso).slice(0, 10);
  const diff = (Date.parse(day) - Date.parse(kyivCalendarDay())) / 86400000;
  if (diff === 0) return " · сьогодні";
  if (diff === 1) return " · завтра";
  if (diff === -1) return " · вчора";
  return diff > 0 ? ` · через ${diff} дн.` : ` · ${-diff} дн. тому`;
}

function isOverdue(task) {
  return !!(
    task.deadline &&
    task.status !== "completed" &&
    new Date(task.deadline) < new Date()
  );
}

function isTaskAssignee(task, currentUser) {
  return !!(
    task &&
    currentUser &&
    (task.assignees || []).some((a) => a.user?.id === currentUser.id)
  );
}

function canDropTask(task, colId, currentUser) {
  if (!task || task.parent_task_id || task.status === colId) return false;
  const isAssignee = isTaskAssignee(task, currentUser);
  if (colId === "assigned")
    return isAssignee && ["in_progress", "under_review"].includes(task.status);
  if (colId === "in_progress")
    return (
      isAssignee &&
      ["assigned", "revision_requested", "under_review"].includes(task.status)
    );
  if (colId === "under_review")
    return (
      (isAssignee && task.status === "in_progress") ||
      (task.can_review && task.status === "revision_requested")
    );
  if (colId === "completed")
    return (
      task.can_review &&
      ["under_review", "revision_requested"].includes(task.status)
    );
  if (colId === "revision_requested")
    return task.can_review && task.status === "under_review";
  return false;
}

export default function TasksPage({
  isAdmin,
  currentUser,
  onOpenTask,
  onNewTask,
}) {
  const [view, setView] = useState(
    () =>
      localStorage.getItem("tasks_view") ||
      (window.matchMedia?.("(max-width: 700px)").matches ? "list" : "kanban"),
  );
  const [filters, update] = useListView("", { group: "all", q: "", status: "", page: 1 });
  const quickFilters = [
    { id: "all", label: "Усі" }, { id: "active", label: "Активні" },
    { id: "mine", label: "Мої" }, { id: "overdue", label: "Прострочені" },
  ];
  const filter = quickFilters.some((v) => v.id === filters.group) ? filters.group : "all";
  const status = view === "list" && KANBAN_COLS.some((c) => c.id === filters.status) ? filters.status : "";
  const search = useDebouncedSearch(filters.q.trim());
  const [revision, setRevision] = useState(0);
  const key = useReadKey(JSON.stringify({
    view: view === "kanban" ? "board" : "list", group: filter, status, search, page: view === "list" ? filters.page : 1,
  }), revision);
  const [response, setResponse] = useState(null);
  const [dragging, setDragging] = useState(null);
  const [revisionModal, setRevisionModal] = useState(null);
  const [actionError, setActionError] = useState("");
  const [pendingId, setPendingId] = useState(null);
  const reload = useCallback(() => setRevision((n) => n + 1), []);
  useEffect(() => {
    let active = true;
    tasksApi.worklist(JSON.parse(key.params))
      .then((data) => {
        if (active) setResponse({ key, data, search });
      })
      .catch((e) => {
        if (active) setResponse({ key, error: e.message || "Помилка завантаження" });
      });
    window.__tasksReload = reload;
    return () => {
      active = false;
      window.__tasksReload = null;
    };
  }, [key, search, reload]);

  const current = search === filters.q.trim() && response?.key === key ? response : null;
  const data = current?.data;
  // Only the search changes group totals. Mark those counts as previous while it changes.
  const groups = response?.data?.groups;
  const updatingGroups = response?.search !== filters.q.trim();
  const emptyGroup = !current && !updatingGroups && groups?.[filter] === 0;
  const allTasks = data?.items || [];
  const page = data?.page || 1;
  const totalPages = data ? Math.ceil(data.total / data.page_size) : 0;
  function switchView(next, column = "") {
    setView(next);
    localStorage.setItem("tasks_view", next);
    update({ status: column, page: 1 });
  }

  async function handleDrop(colId, taskId) {
    const task = allTasks.find((t) => t.id === taskId);
    if (!canDropTask(task, colId, currentUser)) return;
    if (pendingId) return;
    setActionError("");
    if (colId === "revision_requested") {
      setRevisionModal({ taskId });
      return;
    }
    setPendingId(taskId);
    try {
      let updated;
      if (colId === "assigned")
        updated = await tasksApi.update(taskId, { status: "assigned" });
      else if (colId === "in_progress") updated = await tasksApi.start(taskId);
      else if (colId === "under_review") {
        updated =
          task.can_review && task.status === "revision_requested"
            ? await tasksApi.update(taskId, { status: "under_review" })
            : await tasksApi.submit(taskId);
      } else if (colId === "completed")
        updated = await tasksApi.approve(taskId);
      if (updated) refreshAfterAction();
    } catch (e) {
      setActionError(e.message);
    } finally {
      setPendingId(null);
    }
  }
  function refreshAfterAction() {
    window.dispatchEvent(new Event("oscar:day-updated"));
    reload();
  }
  return (
    <div className="page tasks-page">
      <div className="page-head">
        <div className="page-title-row">
          <h1 className="page-title">Задачі</h1>
          <div className="page-counter" aria-hidden={!current || undefined}>
            Задач · <b>{response?.data?.total ?? "—"}</b>
          </div>
        </div>
        <div className="page-actions">
          <GuideSlot ambient goals="task" target="task.new" action="Відкрийте рядок задачі або натисніть «Нова задача»." />
          <div className="view-tabs">
            <button
              aria-pressed={view === "kanban"}
              className={"view-tab" + (view === "kanban" ? " active" : "")}
              onClick={() => switchView("kanban")}
            >
              ⊟ Дошка
            </button>
            <button
              aria-pressed={view === "list"}
              className={"view-tab" + (view === "list" ? " active" : "")}
              onClick={() => switchView("list")}
            >
              ☰ Список
            </button>
          </div>
          <button data-guide="task.new" className="btn primary" onClick={onNewTask}>
            ＋ Нова задача
          </button>
        </div>
      </div>

      <div className="filterbar">
        <div className="field" style={{ minWidth: 0 }}>
          <span className="field-label">Швидкі фільтри</span>
          <div className="task-filter-pills">
            {quickFilters.map((f) => (
              <button
                key={f.id}
                className={"pill" + (filter === f.id ? " on" : "")}
                aria-pressed={filter === f.id}
                onClick={() => {
                  if (filter !== f.id || filters.page !== 1) update({ group: f.id, page: 1 });
                }}
              >
                {f.label}
                <span className="cnt" aria-hidden={!current || undefined}>{groups?.[f.id] ?? "—"}</span>
              </button>
            ))}
          </div>
        </div>
        <label className="field">
          <span className="field-label">Пошук за назвою</span>
          <input className="input" type="search" maxLength={200} value={filters.q}
            onChange={(e) => update({ q: e.target.value, page: 1 })} />
        </label>
        {view === "list" && (
          <label className="field">
            <span className="field-label">Статус</span>
            <select className="select" aria-label="Статус" value={status} onChange={(e) => update({ status: e.target.value, page: 1 })}>
              <option value="">Усі статуси</option>
              {KANBAN_COLS.map((col) => <option key={col.id} value={col.id}>{col.label}</option>)}
            </select>
          </label>
        )}
      </div>

      <StableResults label="Перелік задач" holdScroll className="page-body"
        scope={currentUser?.id} typing={search !== filters.q.trim()} keepRows={response?.data?.items.length && !actionError} pending={!current}>
        {actionError && !revisionModal && (
          <p className="ef-error" role="alert">
            {actionError}
          </p>
        )}
        {current?.error && (
          <div className="qt-notice">
            <p role="alert">Не вдалося завантажити задачі.</p>
            <button
              type="button"
              data-results-nav className="btn ghost small"
              onClick={reload}
            >
              Спробувати ще раз
            </button>
          </div>
        )}
        {!current && (
          <FilterLoading typing={search !== filters.q.trim()} empty={emptyGroup && (view === "kanban"
            ? <KanbanBoard tasks={[]} counts={{}} isAdmin={isAdmin} />
            : <TaskList tasks={[]} />)}>
            Завантаження задач…
          </FilterLoading>
        )}
        {data && view === "kanban" && (
          <KanbanBoard
            tasks={allTasks}
            counts={data.statuses}
            openColumn={(id) => switchView("list", id)}
            onOpenTask={onOpenTask}
            onDrop={handleDrop}
            dragging={dragging}
            setDragging={setDragging}
            isAdmin={isAdmin}
            currentUser={currentUser}
          />
        )}
        {data && view === "list" && (
          <>
            <TaskList tasks={allTasks} onOpenTask={onOpenTask} />
            {totalPages > 1 && (
              <div className="tbl-pagination">
                <button
                  data-results-nav className="pg-btn"
                  disabled={page === 1}
                  onClick={() => update({ page: page - 1 })}
                >
                  ← Назад
                </button>
                <span className="pg-info">
                  {page} / {totalPages} · {data.total} задач
                </span>
                <button
                  data-results-nav className="pg-btn"
                  disabled={page === totalPages}
                  onClick={() => update({ page: page + 1 })}
                >
                  Далі →
                </button>
              </div>
            )}
          </>
        )}
      </StableResults>

      {revisionModal && (
        <TaskRevisionDialog
          taskId={revisionModal.taskId}
          onCancel={() => setRevisionModal(null)}
          onSaved={() => {
            setRevisionModal(null);
            refreshAfterAction();
          }}
        />
      )}
    </div>
  );
}

function KanbanBoard({
  tasks, counts, openColumn,
  onOpenTask,
  onDrop,
  dragging,
  setDragging,
  isAdmin,
  currentUser,
}) {
  const [dropTarget, setDropTarget] = useState(null);
  const draggingTask = tasks.find((t) => t.id === dragging);

  function handleDragStart(e, task) {
    setDragging(task.id);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", task.id);
  }
  function handleDragEnd() {
    setDragging(null);
    setDropTarget(null);
  }
  function handleDragOver(e, colId) {
    if (!draggingTask || !canDropTask(draggingTask, colId, currentUser)) {
      e.dataTransfer.dropEffect = "none";
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    setDropTarget(colId);
  }
  function handleDrop(e, colId) {
    e.preventDefault();
    const taskId = dragging || e.dataTransfer.getData("text/plain");
    if (taskId) onDrop(colId, taskId);
    setDragging(null);
    setDropTarget(null);
  }

  return (
    <div className="kanban-scroll">
      <div className="kanban-v2">
        {KANBAN_COLS.filter(
          (col) =>
            isAdmin ||
            col.id !== "created" ||
            tasks.some((task) => task.status === "created"),
        ).map((col) => {
          const colTasks = tasks.filter((t) => t.status === col.id);
          const isTarget = dropTarget === col.id;
          const canDrop = draggingTask
            ? canDropTask(draggingTask, col.id, currentUser)
            : true;
          return (
            <div
              key={col.id}
              className={
                "k-col" + (draggingTask && !canDrop ? " drop-disabled" : "")
              }
              onDragOver={(e) => handleDragOver(e, col.id)}
              onDragLeave={() => setDropTarget(null)}
              onDrop={(e) => handleDrop(e, col.id)}
              style={
                isTarget
                  ? { outline: "2px solid var(--accent)", outlineOffset: -2 }
                  : {}
              }
            >
              <div className="k-col-head" style={{ color: col.color }}>
                <span className="lbl">{col.label}</span>
                {counts[col.id] > colTasks.length ? (
                  <button type="button" className="cnt task-column-link"
                    aria-label={`Усі ${counts[col.id]} · ${col.label}`}
                    onClick={() => openColumn(col.id)}>
                    Усі {counts[col.id]} <span aria-hidden="true">→</span>
                  </button>
                ) : <span className="cnt">{counts[col.id] || 0}</span>}
              </div>
              <div className="k-col-body">
                {colTasks.length === 0 && (
                  <div
                    style={{
                      fontFamily: "var(--mono)",
                      fontSize: 10,
                      color: "var(--text-faint)",
                      padding: "8px 0",
                      textAlign: "center",
                    }}
                  >
                    Немає задач
                  </div>
                )}
                {colTasks.map((t) => (
                  <KCard
                    key={t.id}
                    task={t}
                    onOpen={onOpenTask}
                    onDragStart={handleDragStart}
                    onDragEnd={handleDragEnd}
                    isDragging={dragging === t.id}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function KCard({ task, onOpen, onDragStart, onDragEnd, isDragging }) {
  const overdue = isOverdue(task);
  const pri = TASK_PRIORITIES.find((p) => p.value === task.priority);
  const priColor = pri?.color || "var(--text-faint)";
  const priLabel = pri?.short || pri?.label || task.priority;

  const subtasksDone =
    task.subtasks?.filter((s) => s.status === "completed").length || 0;
  const subtasksTotal = task.subtasks?.length || 0;
  const progress = subtasksTotal > 0 ? subtasksDone / subtasksTotal : 0;

  const assignees = task.assignees || [];

  const downPosRef = useRef(null);
  function handleMouseDown(e) {
    if (e.button !== 0) return;
    downPosRef.current = { x: e.clientX, y: e.clientY };
  }
  function handleMouseUp(e) {
    if (e.button !== 0 || !downPosRef.current) return;
    const dx = Math.abs(e.clientX - downPosRef.current.x);
    const dy = Math.abs(e.clientY - downPosRef.current.y);
    downPosRef.current = null;
    if (dx < 5 && dy < 5) onOpen(task.id);
  }

  return (
    <div
      className={
        "k-card pri-" + task.priority + (isDragging ? " dragging" : "")
      }
      role="button"
      tabIndex={0}
      aria-label={`Відкрити задачу: ${task.title}`}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen(task.id);
        }
      }}
      draggable={!task.parent_task_id}
      onDragStart={(e) => onDragStart(e, task)}
      onDragEnd={onDragEnd}
      onMouseDown={handleMouseDown}
      onMouseUp={handleMouseUp}
    >
      <div className="k-card-meta">
        <span
          className="k-pri"
          style={{ color: priColor, borderColor: priColor }}
        >
          {priLabel}
        </span>
        {overdue && <span className="k-overdue">Прострочено</span>}
        <span
          style={{
            marginLeft: "auto",
            fontFamily: "var(--mono)",
            fontSize: 9,
            color: "var(--text-faint)",
          }}
        >
          #{task.id?.slice(0, 6) || "—"}
        </span>
      </div>
      <div className="ttl">
        {task.parent_task_id && <small className="sub">Підзадача</small>}
        <span>{task.title}</span>
      </div>
      <div className={"due" + (overdue ? " late" : "")}>
        {task.deadline
          ? `до ${fmtDateShort(task.deadline)}${relDay(task.deadline)}`
          : "Без строку"}
      </div>
      <div className="k-card-foot">
        <div className="k-asg">
          {assignees.slice(0, 3).map((a, i) => (
            <div key={i} className="k-av" title={personLabel(a.user)}>
              {initials(a.user)}
            </div>
          ))}
          {assignees.length > 3 && (
            <span className="more">+{assignees.length - 3}</span>
          )}
          {assignees.length === 0 && (
            <span
              style={{
                fontFamily: "var(--mono)",
                fontSize: 10,
                color: "var(--text-faint)",
              }}
            >
              не призначено
            </span>
          )}
        </div>
        {subtasksTotal > 0 && (
          <div className="k-progress">
            <span>
              {subtasksDone}/{subtasksTotal}
            </span>
            <div className="k-bar">
              <i style={{ width: `${progress * 100}%` }} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function TaskList({ tasks, onOpenTask }) {
  if (tasks.length === 0)
    return (
      <div className="qt-empty" role="status">
        <Icon name="task" size={30} />
        <h2>Задач не знайдено</h2>
      </div>
    );
  return (
    <div className="task-list-cards">
      {tasks.map((t) => {
        const overdue = isOverdue(t);
        const pri = TASK_PRIORITIES.find((p) => p.value === t.priority);
        const st = TASK_STATUSES.find((s) => s.value === t.status);
        return (
          <div
            key={t.id}
            className="task-list-row"
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onOpenTask(t.id);
              }
            }}
            onClick={() => onOpenTask(t.id)}
          >
            <span className="tl-id">#{t.id?.slice(0, 8) || "—"}</span>
            <span className="tl-title">
              {t.parent_task_id && <small className="sub">Підзадача</small>}
              <span>{t.title}</span>
            </span>
            <span
              className="badge tl-priority"
              style={{ color: pri?.color || "var(--text-faint)" }}
            >
              {pri?.label || t.priority}
            </span>
            <span
              className="badge tl-status"
              style={{ color: st?.color || "var(--text-faint)" }}
            >
              {st?.label || t.status}
            </span>
            <span
              className="tl-date"
              style={{ color: overdue ? "var(--danger)" : "var(--text-dim)" }}
            >
              {t.deadline ? `До ${fmtDate(t.deadline)}` : "Без строку"}
            </span>
            <div className="k-asg">
              {(t.assignees || []).slice(0, 3).map((a, i) => (
                <div key={i} className="k-av" title={personLabel(a.user)}>
                  {initials(a.user)}
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
