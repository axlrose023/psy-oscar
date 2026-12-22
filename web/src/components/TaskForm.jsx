import { useGuidanceAction } from "../help/guidance-context.js";
import { GuideSlot } from "../help/Guidance.jsx";
import { GuideTrigger } from "../help/Guide.jsx";
import KyivDeadlineField from "./KyivDeadlineField.jsx";
import { loadCalendarEvents, formatPlanningDate } from "../lib/planning-calendar.js";
import { kyivDateTime, kyivDeadline } from "../lib/dates.js";
import { useCallback, useState, useEffect, useRef } from "react";
import { tasks as tasksApi, events as eventsApi, users } from "../api/index.js";
import { TaskStatusBadge, PriorityBadge, StatusBadge } from "./StatusBadge.jsx";
import { ACTIVITY_TYPES, TASK_PRIORITIES } from "../data.js";
import { personLabel } from "../lib/people.js";
import TaskRevisionDialog from "./TaskRevisionDialog.jsx";
import ConfirmDialog from "./ConfirmDialog.jsx";

function fmtDateTime(iso) {
  if (!iso) return "—";
  const [date, time] = kyivDateTime(iso).split("T");
  return `${formatPlanningDate(date)} · ${time}`;
}
function fmtDate(iso) {
  return iso ? formatPlanningDate(iso.length === 10 ? iso : kyivDateTime(iso).slice(0, 10)) : "—";
}
function eventTitle(event) {
  return event.content || ACTIVITY_TYPES.find((type) => type.value === event.activity_type)?.label || "Захід";
}
const TASK_STATUS_LABELS = {
  created: "Створено",
  assigned: "Призначено",
  in_progress: "У роботі",
  under_review: "На перевірці",
  revision_requested: "Потребує правок",
  completed: "Виконано",
};

const TASK_HISTORY_LABELS = {
  created: "Створення",
  assigned: "Призначення",
  unassigned: "Зняття виконавців",
  in_progress: "У роботі",
  under_review: "На перевірці",
  revision_requested: "Потребує правок",
  completed: "Виконано",
  updated: "Оновлення",
  status_changed: "Зміна статусу",
  deleted: "Видалення",
};

const TASK_HISTORY_DESCRIPTIONS = {
  "Task created": "Задачу створено",
  "Task updated": "Задачу оновлено",
  "Task approved": "Задачу затверджено та виконано",
  "Task deleted": "Задачу видалено",
  "Task returned to work": "Задачу повернуто в роботу",
  "Task started": "Задачу взято в роботу",
  "Task submitted for review": "Задачу передано на перевірку",
};

function formatTaskHistoryDescription(h) {
  const desc = h.description || "";
  if (!desc) return "";
  if (TASK_HISTORY_DESCRIPTIONS[desc]) return TASK_HISTORY_DESCRIPTIONS[desc];
  if (desc.startsWith("Assigned: ")) return `Призначено виконавців: ${desc.slice("Assigned: ".length)}`;
  if (desc.startsWith("Removed assignees: ")) return `Знято виконавців: ${desc.slice("Removed assignees: ".length)}`;
  const statusMatch = desc.match(/^([a-z_]+) → ([a-z_]+)$/);
  if (statusMatch) {
    const from = TASK_STATUS_LABELS[statusMatch[1]] || statusMatch[1];
    const to = TASK_STATUS_LABELS[statusMatch[2]] || statusMatch[2];
    return `Статус змінено: ${from} → ${to}`;
  }
  if (h.event === "revision_requested" && !desc.startsWith("Потрібні правки:")) {
    return `Потрібні правки: ${desc}`;
  }
  return desc;
}

function revisionTextFromDescription(description) {
  const desc = description || "";
  return desc.startsWith("Потрібні правки:")
    ? desc.slice("Потрібні правки:".length).trim()
    : desc;
}

function SectionHead({ title, action }) {
  return (
    <div className="form-section-head" style={{ display:"flex", alignItems:"center", justifyContent:"space-between" }}>
      <div style={{ display:"flex", alignItems:"center", gap:8 }}>
        <span className="form-section-title">{title}</span>
      </div>
      {action}
    </div>
  );
}

function CommentItem({ c }) {
  return (
    <div style={{ padding:"8px 12px", background:"var(--bg-head, #F5F3EE)", borderRadius:6, fontSize:13 }}>
      <div style={{ display:"flex", justifyContent:"space-between", marginBottom:4 }}>
        <b style={{ fontSize:12 }}>{c.author?.username || "—"}</b>
        <span style={{ color:"var(--text-faint)", fontSize:11 }}>{fmtDateTime(c.created_at)}</span>
      </div>
      <div style={{ whiteSpace:"pre-wrap" }}>{c.text}</div>
    </div>
  );
}

function HistoryItem({ h }) {
  const icons = { created:"✦", assigned:"→", unassigned:"←", in_progress:"▶", under_review:"↑", status_changed:"↔", revision_requested:"↺", completed:"✓", updated:"✎", deleted:"×" };
  const label = TASK_HISTORY_LABELS[h.event] || h.event;
  const description = formatTaskHistoryDescription(h);
  return (
    <div style={{ display:"flex", gap:10, fontSize:12, padding:"6px 0", borderBottom:"1px solid var(--border, #E2DDD6)" }}>
      <span style={{ minWidth:16, textAlign:"center", color:"var(--accent, #5B6A4A)" }}>{icons[h.event] || "·"}</span>
      <div style={{ flex:1 }}>
        <span style={{ color:"var(--text-faint)" }}>{fmtDateTime(h.created_at)}</span>{" · "}
        <b>{label}</b>
        <span style={{ color:"var(--text-faint)" }}> · {h.changed_by?.username || "—"}</span>
        {description && <span style={{ color:"var(--text-body)" }}> — {description}</span>}
      </div>
    </div>
  );
}

function EventRow({ ev, onOpen }) {
  return (
    <button
      type="button"
      className="care-row"
      onClick={() => onOpen && onOpen(ev.id)}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "7px 10px",
        borderRadius: 6,
        cursor: onOpen ? "pointer" : "default",
        background: "var(--bg-head, #F5F3EE)",
        fontSize: 13,
      }}
    >
      <div style={{ flex: 1 }}>
        <div style={{ fontWeight: 500 }}>
          {eventTitle(ev)}
        </div>
        <div style={{ fontSize: 11, color: "var(--text-faint)", marginTop: 2 }}>
          {fmtDate(ev.date)}
          {ev.start_time ? " · " + ev.start_time.slice(0, 5) : ""}
        </div>
      </div>
      {ev.is_archived && <span className="sub">Архів</span>}
      <StatusBadge status={ev.status} />
    </button>
  );
}

export default function TaskForm({ taskId, focusEvent, focusChild, backToParent, onClose, onSaved, onOpenEvent, onNewSubtask, onOpenSubtask, currentUser, initialParentTaskId }) {
  const isNew   = !taskId;
  const isAdmin = currentUser?.role === "admin";

  const [task, setTask]           = useState(null);
  const [loading, setLoading]     = useState(!isNew);
  const [saving, setSaving]       = useState(false);
  const [error, setError]         = useState(null);

  const [title, setTitle]         = useState("");
  const [desc, setDesc]           = useState("");
  const [priority, setPriority]   = useState("medium");
  const deadlineDate = useRef(null);
  const [deadline, setDeadline]   = useState("");
  const parentId = initialParentTaskId || "";
  const [reload, setReload] = useState(0);
  const [savedNotice, setSavedNotice] = useState("");
  const [discardAction, setDiscardAction] = useState(null);

  const [psychologists, setPsychologists] = useState([]);
  const [selectedIds, setSelectedIds]     = useState([]);
  const [staffError, setStaffError] = useState("");
  const [staffRetry, setStaffRetry] = useState(0);
  const [psyLoading, setPsyLoading]       = useState(false);

  const [comments, setComments]       = useState(null);
  const [commentText, setCommentText] = useState("");
  const [commentSaving, setCommentSaving] = useState(false);

  const [history, setHistory]           = useState(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [showHistory, setShowHistory]   = useState(false);

  const [linkedEvents, setLinkedEvents]   = useState(null);
  useEffect(() => {
    if (!focusEvent || !linkedEvents || loading) return;
    const frame = requestAnimationFrame(() => {
      const button = document.getElementById("task-event-" + focusEvent)?.querySelector("button");
      button?.scrollIntoView?.({ block: "nearest" });
      button?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusEvent, linkedEvents, loading]);
  useEffect(() => {
    if (focusChild && !loading) document.getElementById("task-child-" + focusChild)?.focus();
  }, [focusChild, loading]);
  const [addEventMode, setAddEventMode]   = useState(null); // null | "pick" | "new"
  const [allEvents, setAllEvents]         = useState(null);
  const [allEventsLoading, setAllEventsLoading] = useState(false);
  const [eventSearch, setEventSearch]     = useState("");
  const [pickerError, setPickerError] = useState("");
  const [pickerRetry, setPickerRetry] = useState(0);
  const [historyError, setHistoryError] = useState("");

  const [showRevision, setShowRevision]   = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const loadTaskHistory = useCallback((openAfterLoad = true) => {
    if (!taskId) return Promise.resolve([]);
    setHistoryLoading(true); setHistoryError("");
    return tasksApi.history(taskId)
      .then((h) => {
        setHistory(h || []);
        if (openAfterLoad) setShowHistory(true);
        return h || [];
      })
      .catch((e) => {
        setHistoryError(e.message);
        setHistory(null);
        if (openAfterLoad) setShowHistory(true);
        return [];
      })
      .finally(() => setHistoryLoading(false));
  }, [taskId]);

  useEffect(() => {
    if (isNew) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      setLoading(true); setError(null);
      try {
        const [t, c, linked, archived] = await Promise.all([tasksApi.get(taskId), tasksApi.comments(taskId),
          loadCalendarEvents(eventsApi.list, { task_id: taskId, calendar_scope: "unit" }),
          loadCalendarEvents(eventsApi.list, { task_id: taskId, calendar_scope: "unit", is_archived: true })]);
        if (!active) return;
        setTask(t); setTitle(t.title); setDesc(t.description || ""); setPriority(t.priority);
        setDeadline(kyivDateTime(t.deadline)); setSelectedIds([]);
        setComments(c); setLinkedEvents([...linked, ...archived]);
      } catch (e) { if (active) setError(e.message); }
      finally { if (active) setLoading(false); }
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [taskId, isNew, reload]);

  useEffect(() => {
    if (isNew || !taskId || task?.status !== "revision_requested" || history !== null || historyLoading || historyError) return;
    const timer = window.setTimeout(() => loadTaskHistory(false), 0);
    return () => window.clearTimeout(timer);
  }, [isNew, taskId, task?.status, history, historyLoading, historyError, loadTaskHistory]);

  useEffect(() => {
    if (!isAdmin && !currentUser?.can_manage_staff) return;
    let active = true;
    const timer = setTimeout(async () => {
      setPsyLoading(true); setStaffError("");
      try {
        const params = {role:"psychologist", is_active:true, is_archived:false, managed_staff:!isAdmin, page_size:100};
        const first = await users.list(params);
        const rows = [...first.items];
        for (let page=2; page<=first.total_pages; page++) rows.push(...(await users.list({...params,page})).items);
        if (active) setPsychologists(rows);
      } catch(e) { if (active) setStaffError(e.message); }
      finally { if (active) setPsyLoading(false); }
    }, 0);
    return () => { active=false; clearTimeout(timer); };
  }, [isAdmin, currentUser?.can_manage_staff, staffRetry]);

  useEffect(() => {
    if (addEventMode !== "pick") return;
    let active = true;
    const timer = setTimeout(async () => {
      setAllEventsLoading(true); setPickerError("");
      try {
        const rows = await loadCalendarEvents(eventsApi.list,{is_archived:false, statuses:["draft","planned","postponed","overdue"],
          search:eventSearch.trim() || undefined});
        if (active) setAllEvents(rows.filter((ev) => !ev.task_id && !ev.calendar_only));
      } catch (e) { if (active) setPickerError(e.message); }
      finally { if (active) setAllEventsLoading(false); }
    }, 160);
    return () => { active=false; clearTimeout(timer); };
  }, [addEventMode,eventSearch,pickerRetry]);

  function toggleHistory() {
    if (showHistory) { setShowHistory(false); return; }
    if (history !== null) { setShowHistory(true); return; }
    loadTaskHistory(true);
  }

  const guidanceAction = useGuidanceAction();
  async function handleCreate() {
    const confirm = guidanceAction("task.create");
    if (deadlineDate.current?.reportValidity() === false) return;
    if (!title.trim()) { setError("Назва обов'язкова"); return; }
    setSaving(true); setError(null);
    try {
      const saved = await tasksApi.create({
        title: title.trim(), description: desc.trim() || null, priority,
        deadline: deadline ? kyivDeadline(deadline) : null,
        assigned_to_ids: selectedIds.length ? selectedIds : null,
        parent_task_id: parentId || null,
      });
      if (saved?.id) confirm({ task: saved.id });
      onSaved?.(saved);
    } catch (e) { setError(e.message); }
    finally { setSaving(false); }
  }

  async function handleUpdate() {
    if (deadlineDate.current?.reportValidity() === false) return;
    if (!title.trim()) { setError("Назва обов'язкова"); return; }
    setSaving(true); setError(null);
    try {
      const changes = {};
      if (title.trim() !== task.title) changes.title = title.trim();
      if (desc.trim() !== (task.description || "")) changes.description = desc.trim() || null;
      if (priority !== task.priority) changes.priority = priority;
      if (deadline !== kyivDateTime(task.deadline)) changes.deadline = deadline ? kyivDeadline(deadline) : null;
      const updated = await tasksApi.update(taskId, changes);
      setTask({...updated,can_review:task.can_review,subtasks:task.subtasks});
      setTitle(updated.title); setDesc(updated.description || ""); setHistory(null); setShowHistory(false);
      setSavedNotice("Зміни збережено"); onSaved?.(updated);
    } catch (e) { setError(e.message); }
    finally { setSaving(false); }
  }

  async function handleAction(action, userId) {
    const key = action === "complete_subtask" ? "complete" : action;
    const confirm = guidanceAction("task." + key);
    setSaving(true); setError(null);
    try {
      let updated;
      if (action === "assign") {
        if (!selectedIds.length) { setError("Оберіть виконавців"); setSaving(false); return; }
        updated = await tasksApi.assign(taskId, { assigned_to_ids: selectedIds });
      } else if (action === "unassign") {
        const ids = userId ? [userId] : [];
        if (!ids.length) { setSaving(false); return; }
        updated = await tasksApi.unassign(taskId, { user_ids: ids });
      } else if (action === "start")   { updated = await tasksApi.start(taskId); }
      else if (action === "return_assigned") { updated = await tasksApi.update(taskId, { status: "assigned" }); }
      else if (action === "return_review") { updated = await tasksApi.update(taskId, { status: "under_review" }); }
      else if (action === "complete_subtask") { updated = await tasksApi.update(taskId, { status: "completed" }); }
      else if (action === "submit")    { updated = await tasksApi.submit(taskId); }
      else if (action === "approve")   { updated = await tasksApi.approve(taskId); }
      else if (action === "delete")    {
        await tasksApi.delete(taskId);
        onSaved?.(); return;
      }
      if (updated) {
        const expectedStatus = { start: "in_progress", submit: "under_review", complete_subtask: "completed", approve: "completed" }[action];
        if (expectedStatus && updated.status === expectedStatus) confirm({ task: taskId });
        if (action === "assign" || action === "unassign") {
          try {
            setTask(await tasksApi.get(taskId));
          } catch (e) {
            onSaved?.(updated);
            if (e.status === 403 || e.status === 404) onClose?.();
            else { setTask(null); setError(e.message); }
            return;
          }
        } else {
          setTask({...updated,can_review:task.can_review,subtasks:task.subtasks});
        }
        setSelectedIds([]); setShowHistory(false); setSavedNotice("");
        setHistory(null);
      }
      onSaved?.(updated);
    } catch (e) { setError(e.message); }
    finally { setSaving(false); }
  }

  function reviewed(updated) {
    setTask({...updated,can_review:task.can_review,subtasks:task.subtasks});
    setShowRevision(false); setHistory(null); setShowHistory(false); setHistoryError("");
    tasksApi.comments(taskId).then(setComments).catch((e) => setError(e.message));
    onSaved?.(updated);
  }

  async function handleAddComment() {
    if (!commentText.trim() || commentSaving) return;
    setCommentSaving(true);
    try {
      const c = await tasksApi.addComment(taskId, commentText.trim());
      setComments(prev => [...(prev || []), c]);
      setCommentText(""); setError(null);
    } catch (e) { setError(e.message); }
    finally { setCommentSaving(false); }
  }

  function toggleAssignee(id) {
    setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  }

  const status      = task?.status || "created";
  const isCompleted = status === "completed";
  const isReadOnly  = isCompleted;
  const subtasks    = task?.subtasks || [];
  const isAssignee  = !!task?.assignees?.some(a => a.user?.id === currentUser?.id);
  const isSubtask   = !!task?.parent_task_id;
  const canCompleteSubtask = isSubtask && !isCompleted && (isAdmin || isAssignee || task?.created_by?.id === currentUser?.id);
  const detailsDirty = isNew
    ? !!(title || desc || deadline || priority !== "medium" || selectedIds.length)
    : !!task && (title.trim() !== task.title || desc.trim() !== (task.description || "") || priority !== task.priority || deadline !== kyivDateTime(task.deadline));
  function leave(action) {
    if (saving || commentSaving) return;
    if (detailsDirty || commentText.trim() || selectedIds.length) setDiscardAction(() => action);
    else action();
  }
  const readReady = isNew || !!task;
  const blocked = saving || detailsDirty || !!selectedIds.length;
  const latestRevision = history?.find(h => h.event === "revision_requested");
  const latestRevisionText = latestRevision ? revisionTextFromDescription(latestRevision.description) : "";

  return (
    <div className="scrim" onClick={() => leave(onClose)}>
      <div className="drawer task-drawer" style={{ width:680 }} onClick={e => e.stopPropagation()}>
        <div className="drawer-head">
          <div className="drawer-title-block">
            <div className="drawer-title">{isNew ? (parentId ? "Нова підзадача" : "Нова задача") : (isSubtask ? "Підзадача" : "Задача")}</div>
            {!isNew && task && <div className="drawer-id" style={{ fontSize:11, color:"var(--text-faint)", marginTop:2 }}>#{task.id?.slice(0,8)}</div>}
          </div>
          <div style={{ display:"flex", alignItems:"center", gap:10 }}>
            <GuideTrigger topic="tasks" capabilities={{
              taskCreate: isNew && readReady,
              taskAssign: isNew ? isAdmin || !!currentUser?.can_manage_staff : task?.can_review && !isReadOnly,
              taskReview: task?.can_review && status === "under_review",
              taskWork: isAssignee && ["assigned", "revision_requested", "in_progress"].includes(status),
              taskLinks: canCompleteSubtask || (!!task && !isCompleted && !isReadOnly),
            }} />
            {task && <TaskStatusBadge status={task.status} />}
            <button className="drawer-close" aria-label="Закрити панель задачі" onClick={() => leave(onClose)}>✕</button>
          </div>
        </div>

        <div className="drawer-body">
          <GuideSlot goals="work" number={3} enabled={!!task && !loading}
            action="Ви відкрили задачу. Звірте строк і поточний статус." />
          <GuideSlot ambient goals="task" number={2} record="task" recordId={taskId} bindRecord
            enabled={readReady && !loading}
            action={isNew ? "Введіть «Назва задачі», за потреби вкажіть строк. Натисніть «Створити»."
              : isAssignee && status === "assigned" ? "Звірте строк і натисніть «Взяти в роботу»."
              : isAssignee && status === "in_progress" && !isSubtask ? "Після виконання додайте результат і натисніть «Здати на перевірку»."
              : status === "revision_requested" && isAssignee ? "Потрібні правки. Прочитайте зауваження й натисніть «Виправити»."
              : status === "under_review" ? task?.can_review
                ? "Перевірте результат і виберіть «Затвердити» або «На доопрацювання»."
                : "Задача на перевірці. Очікуйте рішення того, хто перевіряє."
              : "Звірте статус, строк і доступні дії в задачі."} />
          {loading && <div style={{ textAlign:"center", padding:"40px 0", color:"var(--text-faint)", fontSize:13 }}>Завантаження…</div>}
          {error && <p className="ef-error" role="alert">{error} {!readReady && <button className="text-btn" onClick={() => setReload((n) => n + 1)}>Повторити</button>}</p>}
          {savedNotice && !detailsDirty && <p role="status" className="qt-notice">{savedNotice}</p>}
          {!loading && readReady && (
            <>
              {!isNew && status === "revision_requested" && (
                <div className="revision-note">
                  <div className="revision-note-title">Потрібні правки</div>
                  <div className="revision-note-text">
                    {latestRevisionText || (historyLoading ? "Завантаження вимог…" : "Керівник повернув задачу на доопрацювання. Деталі є в журналі змін або коментарях.")}
                  </div>
                  {latestRevision?.changed_by?.username && (
                    <div className="revision-note-meta">
                      {latestRevision.changed_by.username} · {fmtDateTime(latestRevision.created_at)}
                    </div>
                  )}
                </div>
              )}

              {/* 1. Основне */}
              <div className="form-section">
                <SectionHead title="Основне" />
                <label className="field"><span className="field-label">Назва задачі <span className="req">*</span></span>
                  <input className="input" placeholder="Коротка назва завдання…" value={title} disabled={isReadOnly} onChange={e => setTitle(e.target.value)} />
                </label>
                <label className="field"><span id="task-description-label" className="field-label">Опис</span>
                  <textarea aria-labelledby="task-description-label" className="textarea input" rows={3} value={desc} disabled={isReadOnly} onChange={e => setDesc(e.target.value)} />
                </label>
              </div>

              {/* 2. Параметри */}
              <div className="form-section">
                <SectionHead title="Параметри" />
                <div className="row-2">
                  <label className="field"><span className="field-label">Пріоритет</span>
                    <select className="select" value={priority} disabled={isReadOnly} onChange={e => setPriority(e.target.value)}>
                      {TASK_PRIORITIES.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </label>
                  <KyivDeadlineField inputRef={deadlineDate} value={deadline} onChange={setDeadline} disabled={isReadOnly} />
                </div>
                {isNew && parentId && (
                  <div className="subtask-parent-note">Підзадача для задачі #{parentId.slice(0, 8)}</div>
                )}
              </div>

              <div className="form-section">
                <SectionHead title="Виконавці" />
                {!isNew && <ul className="task-staff">{task.assignees.map(({user}) => <li key={user.id}>
                  <span>{personLabel(user)}</span>
                  {task.can_review && !isReadOnly && (task.assignees.length > 1 || ["created","assigned"].includes(status)) &&
                    <button className="text-btn" disabled={saving || detailsDirty} aria-label={"Зняти виконавця " + user.username} onClick={() => handleAction("unassign",user.id)}>Зняти</button>}
                </li>)}</ul>}
                {!isNew && !task.assignees.length && <p className="hint">Виконавця ще не призначено.</p>}
                {isNew && !isAdmin && !currentUser?.can_manage_staff && <span>{currentUser?.username} · власна задача</span>}
                {(isNew ? (isAdmin || currentUser?.can_manage_staff) : task.can_review && !isReadOnly) && <>
                  {staffError && <p role="alert">{staffError} <button type="button" className="text-btn" onClick={() => setStaffRetry((n) => n + 1)}>Повторити пошук виконавців</button></p>}
                  {psyLoading ? <span role="status">Завантаження виконавців…</span> : <div className="task-staff-options">
                    {psychologists.filter((p) => !task?.assignees.some(a => a.user.id === p.id)).map((p) => <label key={p.id} className="check-row">
                      <input type="checkbox" checked={selectedIds.includes(p.id)} disabled={saving} onChange={() => toggleAssignee(p.id)} />
                      <span>{[p.last_name,p.first_name].filter(Boolean).join(" ") || p.username}{p.last_name && <small className="sub">{p.username}</small>}</span>
                    </label>)}
                  </div>}
                  {!isNew && selectedIds.length > 0 && <button className="btn small" disabled={saving || detailsDirty} onClick={() => handleAction("assign")}>Призначити обраних</button>}
                </>}
              </div>

              {/* 4. Підзадачі */}
              {!isNew && task && !isSubtask && (
                <div className="form-section">
                  <SectionHead title={`Підзадачі (${subtasks.length})`}
                    action={<button className="btn ghost small" type="button" onClick={() => leave(() => onNewSubtask?.(taskId))}>+ Підзадача</button>}
                  />
                  {subtasks.length === 0
                    ? <div style={{ fontSize:12, color:"var(--text-faint)" }}>Підзадач немає</div>
                    : (
                      <div style={{ display:"flex", flexDirection:"column", gap:4 }}>
                        {subtasks.map(s => (
                          <button key={s.id} id={"task-child-"+s.id} className="task-child-row" disabled={s.can_open === false} title={s.can_open === false ? "Картка доступна виконавцю та керівнику" : undefined} onClick={() => leave(() => onOpenSubtask(s.id))}>
                            <TaskStatusBadge status={s.status} /><span>{s.title}</span><PriorityBadge priority={s.priority} />
                          </button>
                        ))}
                      </div>
                    )
                  }
                </div>
              )}

              {/* 5. Пов'язані заходи */}
              {!isNew && (
                <div className="form-section">
                  <SectionHead title="Пов'язані заходи"
                    action={!isReadOnly && (isAdmin || isAssignee || task.created_by.id === currentUser?.id) && addEventMode === null && (
                      <button className="btn ghost small" onClick={() => setAddEventMode("choose")}>+ Захід</button>
                    )}
                  />
                  {linkedEvents !== null && (
                    linkedEvents.length === 0
                      ? <div style={{ fontSize:12, color:"var(--text-faint)" }}>Прив'язаних заходів немає</div>
                      : <div style={{ display:"flex", flexDirection:"column", gap:4 }}>
                          {linkedEvents.map(ev => <div key={ev.id} id={"task-event-"+ev.id}><EventRow ev={ev} onOpen={onOpenEvent ? (id) => leave(() => onOpenEvent(id,taskId)) : null} /></div>)}
                        </div>
                  )}

                  {addEventMode === "choose" && (
                    <div style={{ display:"flex", gap:8, marginTop:8 }}>
                      <button className="btn ghost small" onClick={() => {
                        setAddEventMode("pick");
                        setAllEvents(null); setPickerError("");
                      }}>Існуючий захід</button>
                      <button className="btn primary small" onClick={() => {
                        setAddEventMode(null);
                        leave(() => onOpenEvent?.(null, taskId));
                      }}>Новий захід</button>
                      <button className="btn ghost small" style={{ marginLeft:"auto" }} onClick={() => setAddEventMode(null)}>Скасувати</button>
                    </div>
                  )}

                  {addEventMode === "pick" && (
                    <div style={{ marginTop:8 }}>
                      <input className="input" aria-label="Пошук заходу" placeholder="Зміст, підрозділ або респондент" value={eventSearch}
                        maxLength={160} onChange={e => {setAllEvents(null);setEventSearch(e.target.value);}} autoFocus />
                      {pickerError ? <p role="alert" className="ef-error">{pickerError} <button className="text-btn" onClick={() => setPickerRetry(n=>n+1)}>Повторити</button></p>
                        : allEventsLoading || !allEvents ? <p role="status">Завантаження заходів…</p>
                        : !allEvents.length ? <p className="hint">Доступних заходів за цим запитом немає.</p>
                        : <div className="task-event-options">{allEvents.map(ev =>
                          <button key={ev.id} type="button" className="task-child-row" disabled={saving} onClick={async () => {
                            setSaving(true); setError(null);
                            try {
                              const updated=await eventsApi.update(ev.id,{task_id:taskId,expected_revision:ev.schedule_revision});
                              setLinkedEvents(prev => [...prev,updated]); setAddEventMode(null); setEventSearch("");
                              const fresh = await tasksApi.get(taskId); setTask(fresh); onSaved?.(fresh);
                            } catch(e) {setPickerError(e.message);}
                            finally {setSaving(false);}
                          }}>
                            <span>{eventTitle(ev)}<small className="sub">{fmtDate(ev.date)}</small></span><StatusBadge status={ev.status}/>
                          </button>)}</div>}
                      <button className="btn ghost small" style={{ marginTop:8 }} onClick={() => { setAddEventMode(null); setEventSearch(""); }}>Скасувати</button>
                    </div>
                  )}
                </div>
              )}

              {/* 6. Коментарі */}
              {!isNew && (
                <div className="form-section">
                  <SectionHead title={`Коментарі (${comments?.length ?? "…"})`} />
                  <div style={{ display:"flex", flexDirection:"column", gap:6, maxHeight:220, overflowY:"auto", marginBottom:8 }}>
                    {comments === null && <div style={{ fontSize:12, color:"var(--text-faint)" }}>Завантаження…</div>}
                    {comments?.length === 0 && <div style={{ fontSize:12, color:"var(--text-faint)" }}>Коментарів поки немає</div>}
                    {comments?.map(c => <CommentItem key={c.id} c={c} />)}
                  </div>
                  <div style={{ display:"flex", gap:8 }}>
                    <textarea className="input textarea" rows={2} placeholder="Написати коментар… (Ctrl+Enter)" value={commentText}
                      onChange={e => setCommentText(e.target.value)} style={{ flex:1, resize:"vertical" }}
                      onKeyDown={e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) handleAddComment(); }} />
                    <button className="btn primary small" aria-label="Надіслати коментар" disabled={!commentText.trim() || commentSaving} onClick={handleAddComment} style={{ alignSelf:"flex-end" }}>
                      {commentSaving ? "…" : "↑"}
                    </button>
                  </div>
                </div>
              )}

              {/* 7. Журнал */}
              {!isNew && (
                <div className="form-section">
                  <SectionHead title="Журнал змін"
                    action={<button className="btn ghost small" onClick={toggleHistory}>{showHistory ? "Сховати" : historyLoading ? "…" : "Показати"}</button>}
                  />
                  {task && (
                    <div className="task-history-meta">
                      <span>Автор · {task.created_by?.username || "—"}</span>
                      <span>Створено · {fmtDate(task.created_at)}</span>
                      {task.completed_at && <span>Виконано · {fmtDate(task.completed_at)}</span>}
                    </div>
                  )}
                  {showHistory && (
                    historyError ? <p role="alert">{historyError} <button className="text-btn" onClick={() => loadTaskHistory()}>Повторити</button></p> : history === null ? <div style={{ fontSize:12, color:"var(--text-faint)" }}>Завантаження…</div>
                    : history.length === 0 ? <div style={{ fontSize:12, color:"var(--text-faint)" }}>Журнал порожній</div>
                    : history.map(h => <HistoryItem key={h.id} h={h} />)
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Revision modal */}
        {showRevision && (
          <TaskRevisionDialog taskId={taskId} onCancel={() => setShowRevision(false)} onSaved={reviewed} />
        )}
        {discardAction && <ConfirmDialog title="Відкинути незбережені зміни?" confirmText="Відкинути" cancelText="Продовжити редагування" danger
          onCancel={() => setDiscardAction(null)} onConfirm={() => {setDiscardAction(null);discardAction();}} />}

        <div className="drawer-footer task-footer">
          <div className="actions">
            {canCompleteSubtask && (
              <button className="btn primary small" disabled={blocked} onClick={() => handleAction("complete_subtask")}>Завершити підзадачу ✓</button>
            )}
            {(task?.can_review ?? isAdmin) && !isNew && task && (
              <>
                {!isSubtask && status === "under_review" && <>
                  <button className="btn danger small" disabled={blocked} onClick={() => setShowRevision(true)}>На доопрацювання</button>
                  <button className="btn primary small" disabled={blocked} onClick={() => handleAction("approve")}>Затвердити ✓</button>
                </>}
                {!isSubtask && status === "revision_requested" && <>
                  <button className="btn ghost small" disabled={blocked} onClick={() => handleAction("return_review")}>Назад на перевірку</button>
                  <button className="btn primary small" disabled={blocked} onClick={() => handleAction("approve")}>Затвердити ✓</button>
                </>}
                {status === "created" && <>
                  <button className="btn ghost small" style={{ color:"var(--danger, #b44)" }} disabled={blocked} onClick={() => setConfirmDelete(true)}>Видалити</button>
                </>}
              </>
            )}
            {!isNew && task && isAssignee && !isSubtask && (
              <>
                {(status === "assigned" || status === "revision_requested") && (
                  <button className="btn primary small" disabled={blocked} onClick={() => handleAction("start")}>{status === "revision_requested" ? "Виправити" : "Взяти в роботу"}</button>
                )}
                {status === "in_progress" && (
                  <>
                    <button className="btn ghost small" disabled={blocked} onClick={() => handleAction("return_assigned")}>Назад у призначено</button>
                    <button className="btn primary small" disabled={blocked} onClick={() => handleAction("submit")}>Здати на перевірку ↑</button>
                  </>
                )}
                {status === "under_review" && (
                  <>
                    <button className="btn ghost small" disabled={blocked} onClick={() => handleAction("return_assigned")}>Назад у призначено</button>
                    <button className="btn primary small" disabled={blocked} onClick={() => handleAction("start")}>Назад у роботу</button>
                  </>
                )}
              </>
            )}
            <button className="btn ghost small" onClick={() => leave(onClose)}>{backToParent ? "До основної задачі" : "Закрити"}</button>
            {readReady && !isReadOnly && (isNew || detailsDirty) && (
              <button className="btn primary small" disabled={saving || !title.trim()} onClick={isNew ? handleCreate : handleUpdate}>
                {saving ? "…" : isNew ? "Створити" : "Зберегти"}
              </button>
            )}
          </div>
        </div>
        {confirmDelete && (
          <ConfirmDialog
            title="Видалити задачу?"
            message="Задача та її підзадачі будуть видалені. Цю дію не можна буде скасувати."
            confirmText="Видалити"
            danger
            disabled={blocked}
            onCancel={() => setConfirmDelete(false)}
            onConfirm={() => { setConfirmDelete(false); handleAction("delete"); }}
          />
        )}
      </div>
    </div>
  );
}
