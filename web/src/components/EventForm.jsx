import { RecoveryFields, Attendance } from "./Recovery.jsx";
import { recovery } from "../api/index.js";
import CaseLink from "./CaseLink.jsx";
import { adaptation } from "../api/index.js";
import PlanningDateNotice from "./PlanningDateNotice.jsx";
import { calendarDate, kyivDateTime, kyivDeadline } from "../lib/dates.js";
import { useCallback, useState, useEffect, useRef } from "react";
import {
  events as eventsApi,
  users,
  testing as testingApi,
} from "../api/index.js";
import { weekday, pickerLabel } from "../lib/people.js";
import { ACTIVITY_TYPES, PERSONNEL_CATEGORIES } from "../data.js";
import { StatusBadge } from "./StatusBadge.jsx";
import ConfirmDialog from "./ConfirmDialog.jsx";
import DateField from "./DateField.jsx";
import GroupStudyProtocol from "./GroupStudyProtocol.jsx";
import Icon from "./Icon.jsx";
import { useNavigate } from "react-router-dom";
import { useClinicalWorkflow } from "../lib/clinical-workflow.jsx";

const EVENT_HISTORY_LABELS = {
  created: "Створення",
  updated: "Оновлення",
  completed: "Виконано",
  postponed: "Перенесено",
  cancelled: "Скасовано",
  archived: "Архівовано",
  overdue: "Прострочено",
};

const EVENT_HISTORY_DESCRIPTIONS = {
  "Event created": "Захід створено",
  "Event updated": "Захід оновлено",
  "Event completed": "Захід виконано",
  "Event archived": "Захід архівовано",
  "Automatically marked as overdue": "Автоматично позначено як прострочений",
};

function respondentLabel(u) {
  if (!u) return "";
  const full = [u.last_name, u.first_name, u.patronymic]
    .filter(Boolean)
    .join(" ");
  if (full) return u.username ? `${full} (${u.username})` : full;
  return u.username || "";
}

function formatEventHistoryDescription(h) {
  const desc = h.description || "";
  if (!desc) return "";
  if (EVENT_HISTORY_DESCRIPTIONS[desc]) return EVENT_HISTORY_DESCRIPTIONS[desc];
  if (desc.startsWith("Postponed: "))
    return `Захід перенесено: ${desc.slice("Postponed: ".length)}`;
  if (desc.startsWith("Cancelled: "))
    return `Захід скасовано: ${desc.slice("Cancelled: ".length)}`;
  return desc;
}

export default function EventForm({
  eventId,
  onClose,
  onSaved,
  openHistory,
  linkedTaskId,
  isAdmin,
  currentUser,
  initialDate,
  initialStartTime,
  initialActivityType,
  initialPlan,
  initialPerson,
}) {
  const navigate = useNavigate();
  const { enabled: workspaceEnabled } = useClinicalWorkflow();
  const [profile, setProfile] = useState(null);
  const [profileData, setProfileData] = useState({});
  const [profileDirty, setProfileDirty] = useState(false);
  function changeProfile(key, value) {
    setProfileData((v) => ({ ...v, [key]: value }));
    setProfileDirty(true);
  }
  const [adaptationLink, setAdaptationLink] = useState(null);
  const isNew = !eventId;

  const [loading, setLoading] = useState(isNew ? false : true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [history, setHistory] = useState(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [eventData, setEventData] = useState(null);
  const [testPerson, setTestPerson] = useState("");
  const [psychologists, setPsychologists] = useState([]);
  const [respondents, setRespondents] = useState([]);
  const [respondentSearch, setRespondentSearch] = useState("");

  const [date, setDate] = useState(() => initialDate || calendarDate());
  const [startTime, setStartTime] = useState(initialStartTime || "");
  const [endTime, setEndTime] = useState("");
  const [activity, setActivity] = useState(initialActivityType || "aid");
  const [content, setContent] = useState(initialPlan?.topic || "");
  const [targetUnit, setTargetUnit] = useState(
    initialPlan?.unit || initialPerson?.unit || "",
  );
  const [hrOfficerName, setHrOfficerName] = useState("");
  const [hrOfficers, setHrOfficers] = useState([]); // підказки з раніше введених
  const [people, setPeople] = useState(initialPerson ? [initialPerson] : []); // кого стосується захід: [{id, label}]
  const [category, setCategory] = useState("officer");
  const [planned, setPlanned] = useState("");
  const [isControlled, setIsControlled] = useState(false);
  const [controlSource, setControlSource] = useState("");
  const [deadline, setDeadline] = useState("");
  const [status, setStatus] = useState("draft");
  const [psychologistIds, setPsychologistIds] = useState(
    currentUser?.id ? [currentUser.id] : [],
  );
  const [actionDialog, setActionDialog] = useState(null);
  const [actionForm, setActionForm] = useState({});
  const errorRef = useRef(null);
  const saveCommand = useRef(null);
  const [linked, setLinked] = useState(null); // що внесено за цим заходом

  useEffect(() => {
    if (error && errorRef.current) {
      errorRef.current.scrollIntoView({ block: "center" });
      errorRef.current.focus({ preventScroll: true });
    }
  }, [error]);

  useEffect(() => {
    if (!isAdmin) return;
    const timer = window.setTimeout(() => {
      users
        .list({ role: "psychologist", page_size: 200 })
        .then((res) => setPsychologists(res.items || []))
        .catch(() => setPsychologists([]));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [isAdmin, currentUser?.id]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      users
        .list({
          role: "respondent",
          search: respondentSearch || undefined,
          page_size: 50,
        })
        .then((res) => setRespondents(res.items || []))
        .catch(() => setRespondents([]));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [respondentSearch]);

  // Що вже внесено за цим заходом — щоб зв'язок «захід → результати» був видимий
  useEffect(() => {
    if (!eventId) return;
    const timer = window.setTimeout(() => {
      Promise.all([
        testingApi
          .listResults({ event_id: eventId, page_size: 50 })
          .catch(() => ({ items: [] })),
        testingApi
          .listInterviews({ event_id: eventId, page_size: 50 })
          .catch(() => ({ items: [] })),
        testingApi
          .listCertificates({ event_id: eventId, page_size: 50 })
          .catch(() => ({ items: [] })),
      ]).then(([r, i, c]) =>
        setLinked({
          results: r.items || [],
          interviews: i.items || [],
          certificates: c.items || [],
        }),
      );
    }, 0);
    return () => window.clearTimeout(timer);
  }, [eventId]);

  // Раніше введені ПІБ кадровиків — підказки, щоб не набирати щоразу
  useEffect(() => {
    const timer = window.setTimeout(() => {
      eventsApi
        .hrOfficers()
        .then((res) => setHrOfficers(res || []))
        .catch(() => setHrOfficers([]));
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  // Пошук для списку учасників — окремо від пошуку респондента
  const loadHistory = useCallback(async () => {
    try {
      const h = await eventsApi.history(eventId);
      setHistory(h);
      setHistoryOpen(true);
    } catch (err) {
      setError("Помилка завантаження журналу: " + err.message);
    }
  }, [eventId]);

  useEffect(() => {
    if (isNew) return;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError(null);
      eventsApi
        .get(eventId)
        .then((e) => {
          setEventData(e);
          setDate(e.date || "");
          setStartTime(e.start_time ? e.start_time.slice(0, 5) : "");
          setEndTime(e.end_time ? e.end_time.slice(0, 5) : "");
          setActivity(e.activity_type || "aid");
          setContent(e.content || "");
          setTargetUnit(e.target_unit || "");
          const loaded = (e.participants || []).map((x) => ({
            id: x.user_id,
            label: pickerLabel(x.user),
          }));
          if (loaded.length === 0 && e.respondent_id) {
            loaded.push({
              id: e.respondent_id,
              label: e.respondent_name || "—",
            });
          }
          setPeople(loaded);
          setHrOfficerName(e.hr_officer_name || "");
          setCategory(e.personnel_category || "officer");
          setPlanned(e.planned_count ?? "");
          setIsControlled(e.is_controlled || false);
          setControlSource(e.control_source || "");
          setDeadline(kyivDateTime(e.execution_deadline));
          setStatus(e.status || "draft");
          setPsychologistIds(
            e.assignees?.length
              ? e.assignees.map((a) => a.user.id)
              : [e.psychologist?.id || currentUser?.id].filter(Boolean),
          );
        })
        .catch((err) =>
          setError("Не вдалося завантажити захід: " + err.message),
        )
        .finally(() => setLoading(false));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [eventId, isNew, currentUser?.id]);

  useEffect(() => {
    if (!openHistory || isNew || loading) return;
    const timer = window.setTimeout(() => loadHistory(), 0);
    return () => window.clearTimeout(timer);
  }, [openHistory, isNew, loading, loadHistory]);

  // Захід на конкретну людину — кількість завжди 1, питати нема про що.
  // Поле потрібне лише для групових: за підрозділ або з переліком учасників.
  const isSinglePerson = people.length === 1;

  // Кількість не питаємо, коли її видно з даних: одна людина або поіменний склад.
  // Питаємо лише для заходів на підрозділ, де переліку немає.
  const knownCount = people.length;
  const countIsKnown = knownCount > 0;

  // що підставити у «фактичну кількість» при позначці «Виконано»
  const defaultActualCount =
    activity === "recovery"
      ? String(eventData?.actual_count ?? "")
      : countIsKnown
        ? String(knownCount)
        : "";

  const isReadOnly =
    eventData &&
    (eventData.is_archived || status === "completed" || status === "cancelled");
  const isFinal = status === "completed" || status === "cancelled";
  const isActive =
    status === "planned" || status === "overdue" || status === "postponed";

  useEffect(() => {
    if (eventData?.activity_type !== "adaptation") return;
    let live = true;
    adaptation
      .fromEvent(eventData.id)
      .then((v) => {
        if (live) setAdaptationLink(v);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [eventData]);
  useEffect(() => {
    if (eventData?.activity_type !== "recovery") return;
    let active = true;
    recovery
      .get(eventData.id)
      .then((v) => {
        if (active) {
          setProfile(v);
          setProfileData({
            ...v.data,
            ...(eventData.status === "completed"
              ? { actual_count: v.actual_count }
              : {}),
          });
          setProfileDirty(false);
        }
      })
      .catch((e) => {
        if (active) setProfile({ error: e.message, can_write: false });
      });
    return () => {
      active = false;
    };
  }, [eventData]);
  const newProfile =
    activity === "recovery" &&
    (isNew || (eventData && eventData.activity_type !== "recovery"));
  const targetPerson = isSinglePerson ? people[0].id : null;
  const [profileAccess, setProfileAccess] = useState(null);
  useEffect(() => {
    if (!newProfile) return;
    let active = true;
    recovery
      .options(targetPerson)
      .then((value) => {
        if (active) setProfileAccess({ targetPerson, ...value });
      })
      .catch((err) => {
        if (active)
          setProfileAccess({
            targetPerson,
            can_write: false,
            error: err.message,
          });
      });
    return () => {
      active = false;
    };
  }, [newProfile, targetPerson]);
  const recoveryEditable =
    activity === "recovery" &&
    (newProfile
      ? profileAccess?.targetPerson === targetPerson && profileAccess.can_write
      : profile?.can_write);
  const recoveryBody = { ...profileData, revision: profile?.revision || 0 };
  async function correctRecovery() {
    setSaving(true);
    setError(null);
    try {
      const v = await recovery.save(eventId, recoveryBody);
      setProfile(v);
      setProfileData({ ...v.data, actual_count: v.actual_count });
      setProfileDirty(false);
      onSaved?.({ ...eventData, actual_count: v.actual_count });
      onClose();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }
  async function save(publishStatus) {
    if (!date) {
      setError("Вкажіть дату");
      return;
    }
    if (!activity) {
      setError("Оберіть вид заходу");
      return;
    }
    if (isControlled && !controlSource.trim()) {
      setError("Вкажіть нормативну підставу");
      return;
    }
    if (isControlled && !deadline) {
      setError("Вкажіть строк виконання");
      return;
    }
    let instant = null;
    try {
      if (isControlled && deadline)
        instant =
          deadline === kyivDateTime(eventData?.execution_deadline)
            ? eventData.execution_deadline
            : kyivDeadline(deadline);
    } catch (err) {
      setError(err.message);
      return;
    }
    setSaving(true);
    setError(null);
    const body = {
      date,
      ...(recoveryEditable && profileDirty ? { recovery: recoveryBody } : {}),
      start_time: startTime || null,
      end_time: endTime || null,
      activity_type: activity,
      ...(isNew && activity === "ppsp" && initialPlan
        ? { training_plan_id: initialPlan.id }
        : {}),
      content: content || null,
      target_unit: targetUnit || null,
      // одна людина — це респондент заходу (журнал ППВ веде облік по особі),
      // кілька — поіменний склад групового заходу
      respondent_id: people.length === 1 ? people[0].id : null,
      respondent_name: people.length === 1 ? people[0].label : null,
      hr_officer_name: hrOfficerName || null,
      participant_ids: people.length > 1 ? people.map((p) => p.id) : [],
      personnel_category: category || null,
      planned_count: countIsKnown
        ? knownCount
        : planned !== ""
          ? Number(planned)
          : null,
      is_controlled: isControlled,
      control_source: isControlled ? controlSource : null,
      execution_deadline: instant,
      psychologist_ids: isAdmin ? psychologistIds : undefined,
    };
    try {
      const payload = isNew
        ? {
            ...body,
            status: publishStatus || "draft",
            task_id: linkedTaskId || null,
          }
        : {
            ...body,
            expected_revision: eventData.schedule_revision,
            ...(publishStatus ? { status: publishStatus } : {}),
          };
      const fingerprint = JSON.stringify(payload);
      if (saveCommand.current?.fingerprint !== fingerprint)
        saveCommand.current = { fingerprint, key: crypto.randomUUID() };
      const command = { ...payload, command_id: saveCommand.current.key };
      const savedEvent = isNew
        ? await eventsApi.create(command)
        : await eventsApi.update(eventId, command);
      onSaved?.(savedEvent);
      onClose();
    } catch (err) {
      setError(
        err instanceof TypeError
          ? "Не вдалося отримати підтвердження. Повторіть збереження."
          : err.message,
      );
      setSaving(false);
    }
  }

  function openAction(type) {
    setError(null);
    setActionForm({
      key: crypto.randomUUID(),
      start: eventData?.start_time?.slice(0, 5) || "",
      end: eventData?.end_time?.slice(0, 5) || "",
      staff: [...psychologistIds],
    });
    setActionDialog(type);
  }

  function closeAction() {
    setActionDialog(null);
    setError(null);
  }

  function setActionField(field, value) {
    setActionForm((prev) => ({ ...prev, [field]: value }));
  }

  async function runAction() {
    if (!eventId || !actionDialog) return;
    setSaving(true);
    setError(null);
    const type = actionDialog;
    const command = {
      command_id: actionForm.key,
      expected_revision: eventData.schedule_revision,
    };
    let saved;
    try {
      if (type === "postpone" && !actionForm.reason?.trim()) {
        setError("Вкажіть причину перенесення");
        setSaving(false);
        return;
      }
      if (type === "cancel" && !actionForm.reason?.trim()) {
        setError("Вкажіть причину скасування");
        setSaving(false);
        return;
      }
      if (type === "complete") {
        saved = await eventsApi.complete(eventId, {
          ...command,
          ...(recoveryEditable
            ? {
                recovery: {
                  ...recoveryBody,
                  confirmed:
                    eventData.respondent_id && !eventData.participants?.length
                      ? Number(actionForm.actualCount ?? defaultActualCount) ===
                        1
                        ? [eventData.respondent_id]
                        : []
                      : actionForm.confirmed || [],
                },
              }
            : {}),
          result: actionForm.result || undefined,
          actual_count:
            (actionForm.actualCount ?? defaultActualCount)
              ? Number(actionForm.actualCount ?? defaultActualCount)
              : undefined,
        });
      } else if (type === "postpone") {
        saved = await eventsApi.postpone(eventId, {
          ...command,
          ...(actionForm.start !== (eventData.start_time?.slice(0, 5) || "") ||
          actionForm.end !== (eventData.end_time?.slice(0, 5) || "")
            ? {
                start_time: actionForm.start || null,
                end_time: actionForm.end || null,
              }
            : {}),
          ...(isAdmin &&
          JSON.stringify(actionForm.staff) !== JSON.stringify(psychologistIds)
            ? { psychologist_ids: actionForm.staff }
            : {}),
          reason: actionForm.reason.trim(),
          new_date: actionForm.newDate || undefined,
        });
      } else if (type === "cancel") {
        saved = await eventsApi.cancel(eventId, {
          ...command,
          reason: actionForm.reason.trim(),
        });
      } else if (type === "archive") {
        saved = await eventsApi.archive(eventId, {
          ...command,
          reason: actionForm.reason?.trim(),
        });
      } else if (type === "delete") {
        await eventsApi.delete(eventId);
      }
      setActionDialog(null);
      onSaved?.(saved);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const actType = ACTIVITY_TYPES.find((a) => a.value === activity);
  const displayId = eventId?.slice(0, 8) || "—";
  const errorNotice = error && (
    <div className="ef-error" ref={errorRef} role="alert" tabIndex={-1}>
      {error}
      {actionDialog === "postpone" && (
        <>
          {" "}
          <button
            type="button"
            className="text-btn"
            onClick={() => document.getElementById("move-start")?.focus()}
          >
            Перевірити час
          </button>
        </>
      )}
    </div>
  );

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer">
        {/* ── HEAD ── */}
        <div className="drawer-head">
          <div className="ef-head-left">
            <span className="ef-head-title">
              {isNew ? "Новий захід" : "Захід"}
            </span>
            {!isNew && <span className="ef-head-id">{displayId}</span>}
          </div>
          <div className="ef-head-right">
            {!isNew && <StatusBadge status={status} />}
            <button className="drawer-close" onClick={onClose}>
              ×
            </button>
          </div>
        </div>

        {/* ── BODY ── */}
        <div className="drawer-body">
          <CaseLink kind="event" id={eventId} onOpen={onClose} />
          {eventData?.activity_type === "adaptation" && adaptationLink && (
            <button
              className="btn ghost"
              onClick={() => {
                onClose();
                navigate(
                  `/respondents/${adaptationLink.respondent_id}?section=adaptation&stage=${adaptationLink.stage_id}`,
                );
              }}
            >
              До етапу адаптації
            </button>
          )}
          {eventData?.activity_type === "aid" && eventData.respondent_id && (
            <button
              className="btn secondary"
              onClick={() => {
                onClose();
                navigate(`/care/visits/${eventData.id}`, {
                  state: { fromEvent: true },
                });
              }}
            >
              Запис прийому
            </button>
          )}
          {eventData &&
            !eventData.respondent_id &&
            ["spd", "screening"].includes(eventData.activity_type) && (
              <GroupStudyProtocol key={eventData.id} event={eventData} />
            )}
          {eventData &&
            !eventData.is_archived &&
            eventData.status !== "cancelled" &&
            (eventData.respondent_id || eventData.participants?.length > 0) && (
              <div className="training-event-context">
                {(eventData.participants?.length || 0) > 1 && (
                  <label>
                    Респондент
                    <select
                      className="select"
                      value={testPerson}
                      onChange={(e) => setTestPerson(e.target.value)}
                    >
                      <option value="">Оберіть учасника</option>
                      {eventData.participants.map((p) => (
                        <option key={p.user_id} value={p.user_id}>
                          {pickerLabel(p.user)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <button
                  type="button"
                  className="btn ghost small"
                  disabled={eventData.participants?.length > 1 && !testPerson}
                  onClick={() => {
                    const respondent =
                      testPerson ||
                      eventData.respondent_id ||
                      eventData.participants?.[0]?.user_id;
                    const query = new URLSearchParams({
                      event: eventId,
                      respondent,
                      new: "1",
                    });
                    onClose();
                    navigate(`/questionnaires?${query}`);
                  }}
                >
                  Призначити тестування
                </button>
              </div>
            )}
          {workspaceEnabled && !isNew && activity === "ppsp" && (
            <div className="training-event-context">
              <span>Заняття ППсП</span>
              <button
                type="button"
                className="btn ghost small"
                onClick={() => {
                  onClose();
                  navigate(`/planning/ppsp?event=${eventId}`);
                }}
              >
                Участь, години та результати →
              </button>
            </div>
          )}
          {loading && <div className="ef-loading">Завантаження…</div>}

          {!actionDialog && errorNotice}

          {!loading && (
            <>
              {isReadOnly && (
                <div className="ef-readonly-notice">
                  Захід завершено або архівовано — редагування недоступне
                </div>
              )}

              {/* ── БЛОК 1: Час і тип ── */}
              <div className="ef-block">
                <div className="ef-block-label">Час і тип заходу</div>
                {!isReadOnly && (
                  <PlanningDateNotice
                    day={date}
                    person={isSinglePerson ? people[0].id : undefined}
                  />
                )}
                <div className="ef-row-time">
                  <label className="field ef-date-field">
                    <span className="field-label">
                      Дата <span className="req">*</span>
                      {date && (
                        <span
                          style={{
                            color: "var(--text-faint)",
                            fontWeight: 400,
                          }}
                        >
                          {" "}
                          · {weekday(date)}
                        </span>
                      )}
                    </span>
                    <DateField
                      value={date}
                      onChange={(v) => setDate(v)}
                      disabled={isReadOnly}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Початок</span>
                    <input
                      className="input"
                      type="time"
                      value={startTime}
                      onChange={(e) => setStartTime(e.target.value)}
                      disabled={isReadOnly}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Кінець</span>
                    <input
                      className="input"
                      type="time"
                      value={endTime}
                      onChange={(e) => setEndTime(e.target.value)}
                      disabled={isReadOnly}
                    />
                  </label>
                </div>

                {isAdmin && (
                  <label className="field" style={{ marginTop: 10 }}>
                    <span className="field-label">Відповідальні психологи</span>
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 6,
                        marginTop: 4,
                        maxHeight: 160,
                        overflowY: "auto",
                      }}
                    >
                      {[
                        ...(currentUser?.id ? [currentUser] : []),
                        ...psychologists.filter(
                          (p) => p.id !== currentUser?.id,
                        ),
                      ].map((p) => {
                        const on = psychologistIds.includes(p.id);
                        return (
                          <div
                            key={p.id}
                            className={
                              "checkbox" +
                              (on ? " on" : "") +
                              (isReadOnly ? " disabled" : "")
                            }
                            onClick={() => {
                              if (isReadOnly) return;
                              setPsychologistIds((prev) =>
                                prev.includes(p.id)
                                  ? prev.length > 1
                                    ? prev.filter((id) => id !== p.id)
                                    : prev
                                  : [...prev, p.id],
                              );
                            }}
                          >
                            <span className="checkbox-mark">
                              {on ? "✓" : ""}
                            </span>
                            <div className="checkbox-content">
                              <div className="checkbox-title">
                                {[p.last_name, p.first_name, p.patronymic]
                                  .filter(Boolean)
                                  .join(" ") || p.username}
                              </div>
                              <div className="checkbox-desc">{p.username}</div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </label>
                )}

                <div className="field" style={{ marginTop: 10 }}>
                  <span className="field-label">
                    Вид заходу <span className="req">*</span>
                  </span>
                  <div
                    className="activity-grid"
                    role="radiogroup"
                    aria-label="Вид заходу"
                    style={{ marginTop: 4 }}
                  >
                    {ACTIVITY_TYPES.map((a) => (
                      <div
                        key={a.value}
                        role="radio"
                        aria-checked={activity === a.value}
                        aria-disabled={isReadOnly}
                        tabIndex={isReadOnly ? -1 : 0}
                        onKeyDown={(e) => {
                          if (
                            !isReadOnly &&
                            (e.key === "Enter" || e.key === " ")
                          ) {
                            e.preventDefault();
                            setActivity(a.value);
                          }
                        }}
                        className={
                          "activity-cell" +
                          (activity === a.value ? " on" : "") +
                          (isReadOnly ? " disabled" : "")
                        }
                        onClick={() => !isReadOnly && setActivity(a.value)}
                      >
                        <div className="activity-code">{a.code}</div>
                        {a.code !== a.label && (
                          <div className="activity-name">{a.label}</div>
                        )}
                      </div>
                    ))}
                  </div>
                  <div className="hint">→ {actType?.full}</div>
                </div>
              </div>

              {/* ── БЛОК 2: Зміст ── */}
              <div className="ef-block">
                <div className="ef-block-label">Зміст і об'єкт</div>
                <label className="field">
                  <span className="field-label">Зміст заходу</span>
                  <textarea
                    className="textarea"
                    rows={3}
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    disabled={isReadOnly}
                  />
                </label>
                <div className="row-2" style={{ marginTop: 8 }}>
                  <label className="field">
                    <span className="field-label">Підрозділ / місце</span>
                    <input
                      className="input"
                      value={targetUnit}
                      onChange={(e) => setTargetUnit(e.target.value)}
                      disabled={isReadOnly}
                    />
                  </label>
                  <div className="field">
                    <span className="field-label">
                      Кого стосується захід
                      {people.length > 1 && (
                        <span
                          style={{
                            color: "var(--text-faint)",
                            fontWeight: 400,
                          }}
                        >
                          {" "}
                          · {people.length} осіб
                        </span>
                      )}
                    </span>

                    {people.length > 0 && (
                      <div
                        style={{
                          display: "flex",
                          flexWrap: "wrap",
                          gap: 6,
                          marginBottom: 6,
                        }}
                      >
                        {people.map((r) => (
                          <span
                            key={r.id}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 6,
                              fontSize: 12,
                              background: "var(--bg-hover, #F2F2EE)",
                              border: "1px solid var(--line, #E8E4DC)",
                              borderRadius: 14,
                              padding: "3px 6px 3px 10px",
                            }}
                          >
                            {r.label}
                            {!isReadOnly && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPeople((prev) =>
                                    prev.filter((x) => x.id !== r.id),
                                  )
                                }
                                style={{
                                  border: 0,
                                  background: "none",
                                  cursor: "pointer",
                                  fontSize: 14,
                                  lineHeight: 1,
                                  color: "var(--text-faint)",
                                }}
                              >
                                ×
                              </button>
                            )}
                          </span>
                        ))}
                      </div>
                    )}

                    {!isReadOnly && (
                      <>
                        <input
                          className="input"
                          placeholder={
                            people.length
                              ? "Додати ще людину…"
                              : "Знайти людину за прізвищем…"
                          }
                          value={respondentSearch}
                          onChange={(e) => setRespondentSearch(e.target.value)}
                          autoComplete="off"
                        />
                        {respondentSearch.trim() && (
                          <ul
                            style={{
                              listStyle: "none",
                              margin: "4px 0 0",
                              padding: 0,
                              border: "1px solid var(--line, #E8E4DC)",
                              borderRadius: 6,
                              maxHeight: 190,
                              overflowY: "auto",
                              background: "var(--bg, #fff)",
                            }}
                          >
                            {respondents
                              .filter((r) => !people.some((x) => x.id === r.id))
                              .map((r) => (
                                <li
                                  key={r.id}
                                  onClick={() => {
                                    setPeople((prev) => [
                                      ...prev,
                                      { id: r.id, label: respondentLabel(r) },
                                    ]);
                                    setRespondentSearch("");
                                    if (
                                      r.personnel_category &&
                                      people.length === 0
                                    )
                                      setCategory(r.personnel_category);
                                  }}
                                  style={{
                                    padding: "7px 12px",
                                    cursor: "pointer",
                                    fontSize: 13,
                                    borderBottom:
                                      "1px solid var(--line-light, #F0F0F0)",
                                  }}
                                  onMouseEnter={(e) => {
                                    e.currentTarget.style.background =
                                      "var(--bg-hover, #F5F5F0)";
                                  }}
                                  onMouseLeave={(e) => {
                                    e.currentTarget.style.background =
                                      "transparent";
                                  }}
                                >
                                  <div style={{ fontWeight: 600 }}>
                                    {respondentLabel(r)}
                                  </div>
                                  {(r.military_rank ||
                                    r.personnel_category) && (
                                    <div
                                      style={{
                                        fontSize: 11,
                                        color: "var(--text-faint)",
                                      }}
                                    >
                                      {[
                                        r.military_rank,
                                        PERSONNEL_CATEGORIES.find(
                                          (c) =>
                                            c.value === r.personnel_category,
                                        )?.label,
                                      ]
                                        .filter(Boolean)
                                        .join(" · ")}
                                    </div>
                                  )}
                                </li>
                              ))}
                            {respondents.filter(
                              (r) => !people.some((x) => x.id === r.id),
                            ).length === 0 && (
                              <li
                                style={{
                                  padding: "7px 12px",
                                  fontSize: 13,
                                  color: "var(--text-faint)",
                                }}
                              >
                                Нікого не знайдено. Заведіть людину в розділі
                                «Особовий склад».
                              </li>
                            )}
                          </ul>
                        )}
                        <div className="hint">
                          Одна людина — індивідуальний захід, кілька — груповий.
                          Для заходу на підрозділ залиште порожнім і заповніть
                          «Підрозділ / місце».
                        </div>
                      </>
                    )}
                  </div>
                </div>

                {((!["recovery", "other"].includes(activity) &&
                  (!workspaceEnabled || activity !== "ppsp")) ||
                  hrOfficerName) && (
                  <label className="field" style={{ marginTop: 10 }}>
                    <span className="field-label">ПІБ кадровика</span>
                    <input
                      className="input"
                      list="hr-officers"
                      maxLength={100}
                      placeholder="Прізвище кадровика…"
                      value={hrOfficerName}
                      onChange={(e) => setHrOfficerName(e.target.value)}
                      disabled={isReadOnly}
                      autoComplete="off"
                    />
                    <datalist id="hr-officers">
                      {hrOfficers.map((name) => (
                        <option key={name} value={name} />
                      ))}
                    </datalist>
                    <div className="hint">
                      Кому передається довідка з результатами ППВ. Кадровик
                      працює в кадровому підрозділі й не веде облік у цій
                      системі, тому вписується текстом — поле підказує прізвища,
                      які вже вводили.
                    </div>
                  </label>
                )}

                {/* Кількість питаємо лише тоді, коли її нізвідки взяти */}
                {countIsKnown ? (
                  <div className="field" style={{ marginTop: 10 }}>
                    <span className="field-label">Кількість осіб</span>
                    <div style={{ fontSize: 13, paddingTop: 4 }}>
                      <b>{knownCount}</b>{" "}
                      <span style={{ color: "var(--text-faint)" }}>
                        {knownCount === 1
                          ? "— індивідуальний захід"
                          : "— за переліком осіб"}
                      </span>
                    </div>
                  </div>
                ) : (
                  <label className="field" style={{ marginTop: 10 }}>
                    <span className="field-label">Кількість осіб (план)</span>
                    <input
                      className="input"
                      type="number"
                      min="0"
                      style={{ maxWidth: 120 }}
                      value={planned}
                      onChange={(e) => setPlanned(e.target.value)}
                      disabled={isReadOnly}
                    />
                    <div className="hint">
                      Захід на підрозділ — вкажіть, скільки людей плануєте
                      охопити.
                    </div>
                  </label>
                )}

                <div className="field" style={{ marginTop: 10 }}>
                  <span className="field-label">
                    Категорія особового складу
                  </span>
                  <div
                    className="radio-group"
                    role="radiogroup"
                    aria-label="Категорія особового складу"
                    style={{
                      marginTop: 4,
                      gridTemplateColumns: "repeat(2, 1fr)",
                    }}
                  >
                    {PERSONNEL_CATEGORIES.map((c) => (
                      <div
                        key={c.value}
                        role="radio"
                        aria-checked={category === c.value}
                        aria-disabled={isReadOnly}
                        tabIndex={isReadOnly ? -1 : 0}
                        onKeyDown={(e) => {
                          if (
                            !isReadOnly &&
                            (e.key === "Enter" || e.key === " ")
                          ) {
                            e.preventDefault();
                            setCategory(c.value);
                          }
                        }}
                        className={
                          "radio" +
                          (category === c.value ? " on" : "") +
                          (isReadOnly ? " disabled" : "")
                        }
                        onClick={() => !isReadOnly && setCategory(c.value)}
                      >
                        <span className="radio-dot" />
                        <span>{c.label}</span>
                        <span className="meta">{c.short}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {activity === "recovery" &&
                ((newProfile ? profileAccess?.error : profile?.error) ? (
                  <p className="hint">
                    {newProfile ? profileAccess.error : profile.error}
                  </p>
                ) : (
                  <RecoveryFields
                    data={profileData}
                    onChange={changeProfile}
                    disabled={saving || !recoveryEditable}
                    individual={
                      !!(
                        eventData?.respondent_id &&
                        !eventData.participants?.length
                      )
                    }
                    completed={status === "completed"}
                    history={profile?.history}
                    people={people}
                    onCorrect={correctRecovery}
                  />
                ))}
              {/* ── Що внесено за цим заходом ── */}
              {!isNew &&
                linked &&
                linked.results.length +
                  linked.interviews.length +
                  linked.certificates.length >
                  0 && (
                  <div className="ef-block">
                    <div className="ef-block-label">Внесено за цим заходом</div>
                    <ul
                      style={{
                        listStyle: "none",
                        margin: 0,
                        padding: 0,
                        display: "flex",
                        flexDirection: "column",
                        gap: 6,
                      }}
                    >
                      {linked.results.map((r) => (
                        <li
                          key={r.id}
                          style={{ fontSize: 13, display: "flex", gap: 8 }}
                        >
                          <span
                            style={{
                              color: "var(--text-faint)",
                              fontFamily: "var(--mono)",
                              fontSize: 11,
                              minWidth: 96,
                            }}
                          >
                            Тестування
                          </span>
                          <span>
                            {r.attempt_id ? (
                              <button
                                type="button"
                                className="text-btn"
                                onClick={() => {
                                  onClose();
                                  navigate(`/questionnaires/${r.attempt_id}`);
                                }}
                              >
                                {r.methodic?.short_name || r.methodic?.name}
                              </button>
                            ) : (
                              r.methodic?.short_name || r.methodic?.name
                            )}
                            {r.is_valid === false && (
                              <span style={{ color: "#C0392B" }}>
                                {" "}
                                · недостовірно
                              </span>
                            )}
                          </span>
                        </li>
                      ))}
                      {linked.interviews.map((iv) => (
                        <li
                          key={iv.id}
                          style={{ fontSize: 13, display: "flex", gap: 8 }}
                        >
                          <span
                            style={{
                              color: "var(--text-faint)",
                              fontFamily: "var(--mono)",
                              fontSize: 11,
                              minWidth: 96,
                            }}
                          >
                            Бесіда
                          </span>
                          <span>
                            {iv.conclusion
                              ? iv.conclusion.slice(0, 70)
                              : "протокол внесено"}
                          </span>
                        </li>
                      ))}
                      {linked.certificates.map((c) => (
                        <li
                          key={c.id}
                          style={{ fontSize: 13, display: "flex", gap: 8 }}
                        >
                          <span
                            style={{
                              color: "var(--text-faint)",
                              fontFamily: "var(--mono)",
                              fontSize: 11,
                              minWidth: 96,
                            }}
                          >
                            Довідка ППВ
                          </span>
                          <span>{c.recommended_activity || "складено"}</span>
                        </li>
                      ))}
                    </ul>
                    <div className="hint">
                      Ці записи прив'язані до заходу в модулі «Тестування» — так
                      видно, що саме дав захід.
                    </div>
                  </div>
                )}

              {/* ── БЛОК 3: Контроль ── */}
              <div className="ef-block">
                <div
                  role="checkbox"
                  aria-checked={isControlled}
                  aria-disabled={isReadOnly}
                  tabIndex={isReadOnly ? -1 : 0}
                  onKeyDown={(e) => {
                    if (!isReadOnly && (e.key === "Enter" || e.key === " ")) {
                      e.preventDefault();
                      setIsControlled(!isControlled);
                    }
                  }}
                  className={
                    "ef-control-toggle" +
                    (isControlled ? " on" : "") +
                    (isReadOnly ? " disabled" : "")
                  }
                  onClick={() => !isReadOnly && setIsControlled(!isControlled)}
                >
                  <span
                    className={"ef-control-mark" + (isControlled ? " on" : "")}
                  >
                    {isControlled ? "✓" : ""}
                  </span>
                  <div>
                    <div className="ef-control-title">Контрольний захід</div>
                    <div className="ef-control-sub">
                      Обов'язковий захід за нормативною підставою — наказом,
                      розпорядженням, дорученням. Для нього вказуються підстава
                      і строк; система стежить за строком і після його спливу
                      позначає захід простроченим.
                    </div>
                  </div>
                </div>
                {isControlled && (
                  <div className="ef-control-fields">
                    <div className="row-2-1">
                      <label className="field">
                        <span className="field-label">
                          Нормативна підстава <span className="req">*</span>
                        </span>
                        <input
                          className="input"
                          value={controlSource}
                          onChange={(e) => setControlSource(e.target.value)}
                          disabled={isReadOnly}
                        />
                      </label>
                      <label className="field">
                        <span className="field-label">
                          Строк виконання (Київ) <span className="req">*</span>
                        </span>
                        <input
                          className="input"
                          type="datetime-local"
                          value={deadline}
                          onChange={(e) => setDeadline(e.target.value)}
                          disabled={isReadOnly}
                        />
                      </label>
                    </div>
                  </div>
                )}
              </div>

              {/* ── ЖУРНАЛ ЗМІН (collapsible) ── */}
              {!isNew && (
                <div className="ef-history-block">
                  <button
                    type="button"
                    className="ef-history-toggle"
                    aria-expanded={historyOpen}
                    onClick={() => {
                      if (!historyOpen) loadHistory();
                      else setHistoryOpen(false);
                    }}
                  >
                    <span>Журнал змін</span>
                    <Icon
                      name="chevron"
                      size={16}
                      className="disclosure-chevron"
                    />
                  </button>
                  {historyOpen && history !== null && (
                    <div className="ef-history-body">
                      {history.length === 0 && (
                        <div className="ef-history-empty">Немає записів</div>
                      )}
                      {history.map((h) => (
                        <div key={h.id} className="ef-history-row">
                          <span className="ef-history-time">
                            {h.created_at?.slice(0, 16).replace("T", " ")}
                          </span>
                          <span className="ef-history-type">
                            {EVENT_HISTORY_LABELS[h.event_type] || h.event_type}
                          </span>
                          <span className="ef-history-desc">
                            {formatEventHistoryDescription(h)}
                            {h.schedule_change?.details &&
                              (() => {
                                const { before, after } =
                                  h.schedule_change.details;
                                return (
                                  (before.date !== after.date ||
                                    before.start !== after.start ||
                                    before.end !== after.end) && (
                                    <small style={{ display: "block" }}>
                                      {before.date} {before.start?.slice(0, 5)}–
                                      {before.end?.slice(0, 5)} → {after.date}{" "}
                                      {after.start?.slice(0, 5)}–
                                      {after.end?.slice(0, 5)}
                                    </small>
                                  )
                                );
                              })()}
                          </span>
                          <span className="ef-history-who">
                            {h.changed_by?.username || "система"}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* ── FOOTER ── */}
        {!loading && (
          <div className="ef-footer">
            {!isNew && eventData && (
              <div className="ef-footer-meta">
                автор <b>{eventData.created_by?.username || "—"}</b>
              </div>
            )}
            <div className="ef-footer-actions">
              {/* Нова форма */}
              {isNew && (
                <>
                  <button
                    className="btn ghost"
                    onClick={onClose}
                    disabled={saving}
                  >
                    Скасувати
                  </button>
                  <button
                    className="btn"
                    onClick={() => save("draft")}
                    disabled={saving}
                  >
                    {saving ? "…" : "Зберегти як чернетку"}
                  </button>
                  <button
                    className="btn primary"
                    onClick={() => save("planned")}
                    disabled={saving}
                  >
                    {saving ? "…" : "Запланувати ▸"}
                  </button>
                </>
              )}

              {/* Чернетка */}
              {!isNew && status === "draft" && !eventData?.is_archived && (
                <>
                  {eventData.is_controlled
                    ? eventData.can_archive_professional && (
                        <button
                          className="btn small"
                          onClick={() => openAction("archive")}
                          disabled={saving}
                        >
                          Архівувати чернетку
                        </button>
                      )
                    : eventData.can_delete_draft && (
                        <button
                          className="btn danger small"
                          onClick={() => openAction("delete")}
                          disabled={saving}
                        >
                          Видалити
                        </button>
                      )}
                  <div style={{ flex: 1 }} />
                  <button
                    className="btn ghost"
                    onClick={onClose}
                    disabled={saving}
                  >
                    Закрити
                  </button>
                  <button
                    className="btn"
                    onClick={() => save()}
                    disabled={saving}
                  >
                    {saving ? "…" : "Зберегти"}
                  </button>
                  <button
                    className="btn primary"
                    onClick={() => save("planned")}
                    disabled={saving}
                  >
                    {saving ? "…" : "Запланувати ▸"}
                  </button>
                </>
              )}

              {/* Активний (planned / overdue / postponed) */}
              {!isNew && isActive && !eventData?.is_archived && (
                <>
                  <button
                    className="btn ghost small"
                    onClick={() => openAction("postpone")}
                    disabled={saving}
                  >
                    Перенести
                  </button>
                  <button
                    className="btn danger small"
                    onClick={() => openAction("cancel")}
                    disabled={saving}
                  >
                    Скасувати
                  </button>
                  <div style={{ flex: 1 }} />
                  <button
                    className="btn ghost"
                    onClick={onClose}
                    disabled={saving}
                  >
                    Закрити
                  </button>
                  <button
                    className="btn"
                    onClick={() => save()}
                    disabled={saving}
                  >
                    {saving ? "…" : "Зберегти"}
                  </button>
                  <button
                    className="btn primary"
                    onClick={() => openAction("complete")}
                    disabled={saving}
                  >
                    ✓ Виконано
                  </button>
                </>
              )}

              {/* Завершений / скасований */}
              {!isNew && isFinal && !eventData?.is_archived && (
                <>
                  <button
                    className="btn ghost small"
                    hidden={
                      ["recovery", "other"].includes(activity) &&
                      !eventData.can_archive_professional
                    }
                    onClick={() => openAction("archive")}
                    disabled={saving}
                  >
                    Архівувати
                  </button>
                  <div style={{ flex: 1 }} />
                  <button
                    className="btn ghost"
                    onClick={onClose}
                    disabled={saving}
                  >
                    Закрити
                  </button>
                </>
              )}

              {/* Архів або read-only без кнопок */}
              {!isNew && eventData?.is_archived && (
                <>
                  <div style={{ flex: 1 }} />
                  <button className="btn ghost" onClick={onClose}>
                    Закрити
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </aside>

      {/* ── ДІАЛОГИ ── */}
      {actionDialog === "complete" && (
        <ConfirmDialog
          title="Позначити захід виконаним"
          confirmText="✓ Виконано"
          disabled={
            saving ||
            (activity === "recovery" &&
              ((actionForm.actualCount ?? defaultActualCount) === "" ||
                (actionForm.confirmed?.length || 0) >
                  Number(actionForm.actualCount ?? defaultActualCount) ||
                (!isNew && !profile)))
          }
          cancelDisabled={saving}
          onCancel={closeAction}
          onConfirm={runAction}
        >
          {errorNotice}
          <label className="field">
            <span className="field-label">
              {activity === "recovery"
                ? "Загальний результат для календаря"
                : "Результат (необов'язково)"}
            </span>
            <textarea
              className="textarea"
              rows={3}
              value={actionForm.result || ""}
              onChange={(e) => setActionField("result", e.target.value)}
              placeholder="Опишіть результат заходу…"
            />
          </label>
          <label className="field" style={{ marginTop: 8 }}>
            {activity === "recovery" && (
              <span className="hint">
                План ·{" "}
                {eventData.respondent_name || eventData.target_unit || "Група"}{" "}
                · {eventData.planned_count ?? "кількість не вказано"}
              </span>
            )}
            <span className="field-label">Фактична к-сть осіб</span>
            <input
              className="input"
              type="number"
              min="0"
              style={{ maxWidth: 120 }}
              value={actionForm.actualCount ?? defaultActualCount}
              onChange={(e) => setActionField("actualCount", e.target.value)}
            />
            <div className="hint">
              {activity === "recovery"
                ? eventData.respondent_id && !eventData.participants?.length
                  ? "1 — респондент був присутній, 0 — не був."
                  : "Вкажіть фактичну кількість, включно з присутніми без поіменної відмітки."
                : isSinglePerson
                  ? "Захід на одну людину."
                  : countIsKnown
                    ? `Підставлено за переліком учасників (${knownCount}). Змініть, якщо хтось не прийшов.`
                    : "Скільки людей фактично охоплено."}
            </div>
          </label>
          {recoveryEditable &&
            !(eventData.respondent_id && !eventData.participants?.length) && (
              <Attendance
                people={people}
                value={actionForm.confirmed || []}
                onChange={(ids) => setActionField("confirmed", ids)}
              />
            )}
        </ConfirmDialog>
      )}
      {actionDialog === "postpone" && (
        <ConfirmDialog
          title="Перенести захід"
          confirmText="Перенести"
          disabled={
            saving || !actionForm.reason?.trim() || !actionForm.staff?.length
          }
          cancelDisabled={saving}
          onCancel={closeAction}
          onConfirm={runAction}
        >
          {errorNotice}
          <p>
            Було: {eventData.date} ·{" "}
            {eventData.start_time
              ? eventData.start_time.slice(0, 5) +
                "–" +
                (eventData.end_time?.slice(0, 5) || "…")
              : "без часу"}
          </p>
          <label className="field">
            <span className="field-label">Нова дата (необов'язково)</span>
            <DateField
              value={actionForm.newDate || ""}
              onChange={(v) => setActionField("newDate", v)}
            />
          </label>
          {!actionForm.newDate && (
            <p className="hint">
              Без нової дати зустріч залишиться на {eventData.date}.
            </p>
          )}
          <PlanningDateNotice
            day={actionForm.newDate || eventData.date}
            person={eventData.respondent_id}
          />
          <div className="row-2">
            <label className="field">
              <span className="field-label">Новий початок</span>
              <input
                id="move-start"
                className="input"
                type="time"
                value={actionForm.start || ""}
                onChange={(e) => setActionField("start", e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">Новий кінець</span>
              <input
                className="input"
                type="time"
                value={actionForm.end || ""}
                onChange={(e) => setActionField("end", e.target.value)}
              />
            </label>
          </div>
          {isAdmin ? (
            <fieldset>
              <legend>Виконавці</legend>
              {Array.from(
                new Map(
                  [
                    ...(eventData.assignees || []).map((a) => a.user),
                    ...psychologists,
                  ].map((u) => [u.id, u]),
                ).values(),
              ).map((u) => (
                <label className="check-row" key={u.id}>
                  <input
                    type="checkbox"
                    checked={actionForm.staff.includes(u.id)}
                    onChange={(e) =>
                      setActionField(
                        "staff",
                        e.target.checked
                          ? [...actionForm.staff, u.id]
                          : actionForm.staff.filter((id) => id !== u.id),
                      )
                    }
                  />{" "}
                  {respondentLabel(u)}
                </label>
              ))}
            </fieldset>
          ) : (
            <p className="hint">
              Виконавці ·{" "}
              {(eventData.assignees?.length
                ? eventData.assignees.map((a) => respondentLabel(a.user))
                : [respondentLabel(eventData.psychologist)]
              ).join(", ")}
            </p>
          )}
          <label className="field">
            <span className="field-label">Причина перенесення *</span>
            <textarea
              className="textarea"
              rows="2"
              value={actionForm.reason || ""}
              onChange={(e) => setActionField("reason", e.target.value)}
            />
          </label>
        </ConfirmDialog>
      )}
      {actionDialog === "cancel" && (
        <ConfirmDialog
          title="Скасувати захід?"
          confirmText="Скасувати"
          danger
          disabled={saving || !actionForm.reason?.trim()}
          cancelDisabled={saving}
          onCancel={closeAction}
          onConfirm={runAction}
        >
          {errorNotice}
          <label className="field">
            <span className="field-label">
              Причина <span className="req">*</span>
            </span>
            <textarea
              className="textarea"
              rows={3}
              value={actionForm.reason || ""}
              onChange={(e) => setActionField("reason", e.target.value)}
            />
          </label>
        </ConfirmDialog>
      )}
      {actionDialog === "archive" && (
        <ConfirmDialog
          title="Архівувати захід?"
          message="Запис буде приховано з активного журналу планування."
          confirmText="Архівувати"
          disabled={
            saving || (status === "draft" && !actionForm.reason?.trim())
          }
          cancelDisabled={saving}
          onCancel={closeAction}
          onConfirm={runAction}
        >
          {errorNotice}
          {status === "draft" && (
            <label className="field">
              <span className="field-label">Підстава архівування *</span>
              <textarea
                className="textarea"
                value={actionForm.reason || ""}
                onChange={(e) => setActionField("reason", e.target.value)}
              />
            </label>
          )}
        </ConfirmDialog>
      )}
      {actionDialog === "delete" && (
        <ConfirmDialog
          title="Видалити чернетку?"
          message="Цю дію не можна буде скасувати."
          confirmText="Видалити"
          danger
          disabled={saving}
          cancelDisabled={saving}
          onCancel={closeAction}
          onConfirm={runAction}
        >
          {errorNotice}
        </ConfirmDialog>
      )}
    </>
  );
}
