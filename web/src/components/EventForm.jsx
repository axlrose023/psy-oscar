import { useGuidance } from "../help/guidance-context.js";
import { useGuidanceAction } from "../help/guidance-context.js";
import { GuideSlot } from "../help/Guidance.jsx";
import { GuideTrigger } from "../help/Guide.jsx";
import KyivDeadlineField from "./KyivDeadlineField.jsx";
import useTrainingUnits from "../hooks/useTrainingUnits.js";
import useRecordPage from "../hooks/useRecordPage.js";
import RecordPager from "./RecordPager.jsx";
import AdditionalWorkFields from "./AdditionalWorkFields.jsx";
import { additionalChanges, additionalDetails, additionalError, additionalLabel, hasSpecialistRecipient } from "../lib/additional-work.js";
import RespondentPicker from "./RespondentPicker.jsx";
import { isIndividualRecovery, recoveryCorrectionChanged, validRecoveryAttendance } from "../lib/recovery.js";
import { RecoveryFields, Attendance } from "./Recovery.jsx";
import { recovery } from "../api/index.js";
import CaseLink from "./CaseLink.jsx";
import { adaptation } from "../api/index.js";
import PlanningDateNotice from "./PlanningDateNotice.jsx";
import { kyivCalendarDay, formatPlanningDate } from "../lib/planning-calendar.js";
import { kyivDateTime, kyivDeadline } from "../lib/dates.js";
import { Fragment, useCallback, useState, useEffect, useId, useRef } from "react";
import {
  events as eventsApi,
  testing as testingApi,
} from "../api/index.js";
import { weekday, pickerLabel, personLabel, fmtKyivDateTime } from "../lib/people.js";
import { ACTIVITY_TYPES, PERSONNEL_CATEGORIES } from "../data.js";
import { StatusBadge } from "./StatusBadge.jsx";
import ConfirmDialog from "./ConfirmDialog.jsx";
import DateField from "./DateField.jsx";
import GroupStudyProtocol from "./GroupStudyProtocol.jsx";
import Icon from "./Icon.jsx";
import { useLocation, useNavigate } from "react-router-dom";
import { adaptationStagePath, useClinicalWorkflow } from "../lib/clinical-workflow.jsx";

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

function defaultPersonnelCategory(activity) {
  return activity === "other" || activity === "ppsp" ? "" : "officer";
}

function eventPerformers(event, fallbackId) {
  return event.assignees?.length
    ? event.assignees.map(a => a.user.id)
    : [event.psychologist?.id || fallbackId].filter(Boolean);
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
  initialUnit,
  initialTestPerson,
  focusResults,
  focusAttempt,
  focusResult,
  groupMethod,
  fromReport,
  taskOrigin,
  onNavigateAway,
  onScreeningResult,
  initialActivityType,
  initialPlan,
  initialPerson,
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const { enabled: workspaceEnabled } = useClinicalWorkflow();
  const [profile, setProfile] = useState(null);
  const [profileData, setProfileData] = useState({});
  const [recoveryFormat, setRecoveryFormat] = useState(initialPerson ? "individual" : null);
  const [profileRetry, setProfileRetry] = useState(0);
  const [profileConflict, setProfileConflict] = useState(false);
  const [correctingProfile, setCorrectingProfile] = useState(false);
  const [discard, setDiscard] = useState(null);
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
  const [testPerson, setTestPerson] = useState(initialTestPerson || "");
  const individualCare = eventData?.activity_type === "aid" && !!eventData.respondent_id;
  const multipleTestParticipants = eventData?.participants?.length > 1;
  const selectedParticipant = eventData?.participants?.find((p) => p.user_id === testPerson);
  const lostTestPerson = initialTestPerson && eventData && testPerson === initialTestPerson &&
    !selectedParticipant && eventData.respondent_id !== initialTestPerson;
  const testRespondent = multipleTestParticipants
    ? selectedParticipant?.user_id
    : lostTestPerson ? null : eventData?.respondent_id || eventData?.participants?.[0]?.user_id;
  const screening = eventData?.activity_type === "screening";
  const [psychologists, setPsychologists] = useState([]);

  const [date, setDate] = useState(() => initialDate || kyivCalendarDay());
  const [startTime, setStartTime] = useState(initialStartTime || "");
  const [endTime, setEndTime] = useState("");
  const [activity, setActivity] = useState(initialActivityType || "aid");
  const unitListId = useId();
  const trainingUnits = useTrainingUnits(activity === "ppsp");
  const [content, setContent] = useState(initialPlan?.topic || "");
  const [targetUnit, setTargetUnit] = useState(
    initialPlan?.unit || initialPerson?.unit || initialUnit || "",
  );
  const [hrOfficerName, setHrOfficerName] = useState("");
  const [hrOfficers, setHrOfficers] = useState([]); // підказки з раніше введених
  const [people, setPeople] = useState(initialPerson ? [initialPerson] : []); // кого стосується захід: [{id, label}]
  const [category, setCategory] = useState(initialPerson?.personnel_category || defaultPersonnelCategory(initialActivityType));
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
  const [extra, setExtra] = useState(null),
    [recipient, setRecipient] = useState("");
  const [eventRetry, setEventRetry] = useState(0);
  const [additionalConflict, setAdditionalConflict] = useState(false);
  const canSchedule =
    isAdmin ||
    !!(currentUser?.calendar_registrar || currentUser?.can_manage_staff);
  const delegated =
    !isAdmin && psychologistIds.some((id) => id !== currentUser?.id);
  const resultHeading = useRef(null);
  const screeningPerson = useRef(null);
  const eventDateInput = useRef(null);
  const deadlineDateInput = useRef(null);
  const moveDateInput = useRef(null);
  const errorRef = useRef(null);
  const saveCommand = useRef(null);
  const linkedScope = eventId && eventData?.id === eventId && !eventData.calendar_only
    ? { event_id: eventId } : null;
  const results = useRecordPage(testingApi.listResults, linkedScope, 12, eventData);
  const interviews = useRecordPage(testingApi.listInterviews, linkedScope, 12, eventData);
  const certificates = useRecordPage(testingApi.listCertificates, linkedScope, 12, eventData);
  const hasLinked = [results, interviews, certificates].some((records) => records.total || records.error);


  useEffect(() => {
    if (error && errorRef.current) {
      errorRef.current.scrollIntoView({ block: "center" });
      errorRef.current.focus({ preventScroll: true });
    }
  }, [error]);

  useEffect(() => {
    if (!canSchedule) return;
    let live = true;
    eventsApi
      .schedulingStaff()
      .then((rows) => {
        if (live) setPsychologists(rows);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [canSchedule, currentUser?.id]);
  useEffect(() => {
    if (!focusResults || !results.total || lostTestPerson) return;
    const target = (focusAttempt && document.getElementById("event-attempt-" + focusAttempt)) ||
      (focusResult && document.getElementById("event-result-" + focusResult)) ||
      resultHeading.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: "center" });
  }, [focusResults, focusAttempt, focusResult, results.total, results.items, lostTestPerson]);
  useEffect(() => {
    if (!screening || !initialTestPerson || (focusResults && !lostTestPerson)) return;
    const frame = requestAnimationFrame(() => screeningPerson.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [screening, initialTestPerson, focusResults, lostTestPerson]);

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
          setExtra(e.extra_work || null);
          setRecipient(e.specialist_recipient_id || "");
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
          if (e.activity_type === "recovery") setRecoveryFormat(isIndividualRecovery(e) ? "individual" : "group");
          setHrOfficerName(e.hr_officer_name || "");
          setCategory(e.personnel_category || defaultPersonnelCategory(e.activity_type));
          setPlanned(e.planned_count ?? "");
          setIsControlled(e.is_controlled || false);
          setControlSource(e.control_source || "");
          setDeadline(kyivDateTime(e.execution_deadline));
          setStatus(e.status || "draft");
          setPsychologistIds(eventPerformers(e, currentUser?.id));
        })
        .catch((err) =>
          setError("Не вдалося завантажити захід: " + err.message),
        )
        .finally(() => setLoading(false));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [eventId, isNew, currentUser?.id, eventRetry]);

  useEffect(() => {
    if (!openHistory || isNew || loading) return;
    const timer = window.setTimeout(() => loadHistory(), 0);
    return () => window.clearTimeout(timer);
  }, [openHistory, isNew, loading, loadHistory]);

  // Захід на конкретну людину — кількість завжди 1, питати нема про що.
  // Поле потрібне лише для групових: за підрозділ або з переліком учасників.
  const isRecovery = activity === "recovery";
  const isAdditional = activity === "other";
  const isTraining = activity === "ppsp";
  const Audience = isAdditional ? "details" : Fragment;
  const individualRecovery = recoveryFormat ? recoveryFormat === "individual" : people.length === 1;
  const isSinglePerson = people.length === 1 && (!isRecovery || individualRecovery);
  const calendarEntryOnly = delegated && (!(isAdditional || isRecovery) || isNew);
  const recoveryTargetLocked = isRecovery && profile?.revision > 0;
  const savedRoster = eventData?.participants?.map((p) => p.user_id) || [];
  const savedPeople = savedRoster.length ? savedRoster : [eventData?.respondent_id].filter(Boolean);
  const rosterChanged = savedPeople.length !== people.length || people.some(p => !savedPeople.includes(p.id));

  // Кількість не питаємо, коли її видно з даних: одна людина або поіменний склад.
  // Питаємо лише для заходів на підрозділ, де переліку немає.
  const knownCount = people.length;
  const countIsKnown = knownCount > 0 && !isTraining && (!isRecovery || individualRecovery);

  // що підставити у «фактичну кількість» при позначці «Виконано»
  const defaultActualCount =
    isRecovery || isAdditional || isTraining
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
    if (eventData?.calendar_only || eventData?.activity_type !== "adaptation")
      return;
    let live = true;
    adaptation
      .fromEvent(eventData.id)
      .then((v) => {
        if (live) setAdaptationLink(v && { ...v, eventId: eventData.id });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [eventData]);
  useEffect(() => {
    if (eventData?.calendar_only || eventData?.activity_type !== "recovery")
      return;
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
        if (active) setProfile({ error: e.message, denied: e.status === 403, can_write: false });
      });
    return () => {
      active = false;
    };
  }, [eventData, profileRetry]);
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
            denied: err.status === 403,
          });
      });
    return () => {
      active = false;
    };
  }, [newProfile, targetPerson, profileRetry]);
  const recoveryEditable =
    isRecovery && !calendarEntryOnly &&
    (newProfile
      ? profileAccess?.targetPerson === targetPerson && profileAccess.can_write
      : profile?.can_write);
  const recoveryBody = { ...profileData, revision: profile?.revision || 0 };
  const profileState = newProfile
    ? (profileAccess?.targetPerson === targetPerson ? profileAccess : null)
    : profile;
  const invalidMinutes = profileData.minutes != null && (!Number.isInteger(profileData.minutes) || profileData.minutes < 1 || profileData.minutes > 1440);
  const correctionChanged = correctingProfile && profileDirty && recoveryCorrectionChanged(profileData, profile);
  function validRecoveryDuration() {
    if (!isRecovery || !profileDirty || !invalidMinutes) return true;
    setError("Вкажіть цілу тривалість від 1 до 1440 хвилин або залиште поле порожнім.");
    return false;
  }
  function leaveProfile(action) {
    if (saving) return;
    if ((isRecovery && profileDirty) || additionalDirty) setDiscard(() => action);
    else action();
  }

  function openEventTest(path, respondentId, showResults = false) {
    const state = screening && respondentId ? {
      returnTo: location.pathname + location.search,
      returnState: {
        ...location.state,
        reopenEvent: { id: eventId, testPerson: respondentId, focusResults: showResults },
      },
    } : undefined;
    (state ? onNavigateAway || onClose : onClose)();
    navigate(path, { state });
  }
  function stopCorrection() {
    setProfileData({...profile.data, actual_count: profile.actual_count});
    setProfileDirty(false);
    setCorrectingProfile(false);
    setProfileConflict(false);
    setError(null);
  }
  const [correctionReason, setCorrectionReason] = useState(null);
  const [correctedCount, setCorrectedCount] = useState("");
  const workDetails = additionalDetails(extra);
  const recipientId = hasSpecialistRecipient(extra?.kind) ? recipient || null : null;
  const workChanged = JSON.stringify(workDetails) !== JSON.stringify(additionalDetails(eventData?.extra_work)) ||
    recipientId !== (eventData?.specialist_recipient_id || null);
  const correctionChangedWork = workChanged || correctedCount !== String(eventData?.actual_count ?? "");
  const additionalDirty = isAdditional && (workChanged || (correctionReason !== null && (correctionChangedWork || !!correctionReason.trim())));

  function resetAdditional() {
    setExtra(eventData?.extra_work || null);
    setRecipient(eventData?.specialist_recipient_id || "");
    setCorrectionReason(null);
    setCorrectedCount("");
    setAdditionalConflict(false);
    setError(null);
  }
  function selectActivity(next) {
    if (activity === next) return;
    leaveProfile(() => {
      const fallback = defaultPersonnelCategory(next);
      if (!fallback && !people.length && !eventData?.personnel_category) setCategory("");
      else if (fallback && !category) setCategory(fallback);
      setActivity(next);
    });
  }
  function commandFor(payload) {
    const fingerprint = JSON.stringify(payload);
    if (saveCommand.current?.fingerprint !== fingerprint)
      saveCommand.current = { fingerprint, key: crypto.randomUUID() };
    return { ...payload, command_id: saveCommand.current.key };
  }
  async function correctAdditional() {
    const confirm = guidanceAction("other.save");
    const problem = additionalError(workDetails, correctedCount);
    if (problem) { setError(problem); return; }
    setSaving(true);
    setError(null);
    try {
      const updated = await eventsApi.update(eventId, commandFor({
        expected_revision: eventData.schedule_revision,
        correction_reason: correctionReason.trim(),
        extra_work: workDetails,
        specialist_recipient_id: recipientId,
        actual_count: correctedCount === "" ? null : Number(correctedCount),
      }));
      confirm({ event: eventId });
      onSaved?.(updated);
      onClose();
    } catch (err) {
      setAdditionalConflict(err.status === 409);
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }
  async function correctRecovery() {
    const confirm = guidanceAction("recovery.save");
    if (!validRecoveryDuration()) return;
    setSaving(true);
    setError(null);
    try {
      const v = await recovery.save(eventId, recoveryBody);
      confirm({ event: eventId });
      setProfile(v);
      setProfileData({ ...v.data, actual_count: v.actual_count });
      setProfileDirty(false);
      onSaved?.({ ...eventData, actual_count: v.actual_count });
      onClose();
    } catch (e) {
      setProfileConflict(e.status === 409);
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }
  const guidanceAction = useGuidanceAction();
  const guidance = useGuidance();
  const confirmedScreenResult = guidance?.run?.confirmed["screen.result"] &&
    guidance.run.records.result;
  const returnedScreenResult = confirmedScreenResult && results.items.find(
    (item) => item.id === confirmedScreenResult || item.attempt_id === confirmedScreenResult,
  );
  const recoveryWaiting = isRecovery && (!profile || Boolean(profile.error));
  const additionalBlocker = isAdditional && additionalError(workDetails);
  const goalActivity = { screen: "screening", group: "spd", recovery: "recovery", other: "other", training: "ppsp" }[guidance?.run?.goal.id];
  const chooseActivity = goalActivity && activity !== goalActivity;
  const activityLabel = ACTIVITY_TYPES.find((type) => type.value === goalActivity)?.full;
  async function save(publishStatus) {
    const confirm = guidanceAction("event.plan");
    if (eventDateInput.current?.reportValidity() === false || deadlineDateInput.current?.reportValidity() === false) return;
    const workError = isAdditional && !calendarEntryOnly && additionalError(workDetails);
    if (workError) { setError(workError); return; }
    if (!validRecoveryDuration()) return;
    if (isRecovery && profileDirty && !recoveryEditable) {
      setError("Професійний запис ще не можна зберегти. Перевірте доступ або повторіть завантаження."); return;
    }
    if (isRecovery && individualRecovery && !people.length) {
      setError("Оберіть респондента для індивідуальної зустрічі.");
      return;
    }
    if (isRecovery && !individualRecovery && (publishStatus || status) !== "draft" &&
        !people.length && !targetUnit.trim() && !(Number(planned) > 0)) {
      setError("Додайте учасника, вкажіть підрозділ або планову кількість осіб.");
      return;
    }
    if ((isTraining || (isRecovery && !individualRecovery)) && planned !== "" && (!Number.isInteger(Number(planned)) || Number(planned) < people.length)) {
      setError("Планова кількість має охоплювати всіх доданих учасників."); return;
    }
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
      end_time: calendarEntryOnly ? null : endTime || null,
      ...((isAdditional && !calendarEntryOnly) || eventData?.extra_work
        ? {
            extra_work: activity === "other" ? workDetails : null,
            specialist_recipient_id: activity === "other" ? recipientId : null,
          }
        : {}),
      activity_type: activity,
      ...(isNew && activity === "ppsp" && initialPlan
        ? { training_plan_id: initialPlan.id }
        : {}),
      content: content || null,
      target_unit: targetUnit || null,
      // одна людина — це респондент заходу (журнал ППВ веде облік по особі),
      // кілька — поіменний склад групового заходу
      respondent_id: isSinglePerson ? people[0].id : null,
      respondent_name: isSinglePerson ? people[0].label : null,
      hr_officer_name: hrOfficerName || null,
      participant_ids: isSinglePerson ? [] : people.map((p) => p.id),
      personnel_category: category || null,
      planned_count: countIsKnown
        ? knownCount
        : planned !== ""
          ? Number(planned)
          : (isRecovery || isTraining) && people.length ? people.length : null,
      is_controlled: isControlled,
      control_source: isControlled ? controlSource : null,
      execution_deadline: instant,
      psychologist_ids: canSchedule ? psychologistIds : undefined,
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
      const command = commandFor(payload);
      const savedEvent = isNew
        ? await eventsApi.create(command)
        : await eventsApi.update(eventId, command);
      if (savedEvent.status === "planned") confirm({ event: savedEvent.id });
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
    if (type === "complete" && !validRecoveryDuration()) return;
    if (isRecovery && profileDirty && type !== "complete") {
      setError("Спочатку збережіть зміни професійного запису.");
      return;
    }
    if (type !== "complete" && additionalDirty) {
      setError("Спочатку збережіть зміни в обліку або скасуйте їх.");
      return;
    }
    const savedActivity = eventData?.activity_type;
    if (type === "complete" && (isAdditional || isTraining || ["other", "recovery", "ppsp"].includes(savedActivity)) && (
      activity !== savedActivity || rosterChanged || (isRecovery && individualRecovery !== isIndividualRecovery(eventData)) ||
      category !== (eventData.personnel_category || defaultPersonnelCategory(savedActivity)) || isControlled !== Boolean(eventData.is_controlled) ||
      (isControlled && (controlSource !== (eventData.control_source || "") || deadline !== kyivDateTime(eventData.execution_deadline))) ||
      (canSchedule && psychologistIds.slice().sort().join() !== eventPerformers(eventData, currentUser?.id).sort().join()) ||
      targetUnit !== (eventData.target_unit || "") || content !== (eventData.content || "") ||
      date !== eventData.date || startTime !== (eventData.start_time?.slice(0,5) || "") ||
      endTime !== (eventData.end_time?.slice(0,5) || "") || String(planned) !== String(eventData.planned_count ?? "")
    )) { setError("Спочатку збережіть зміни в плані, потім позначте захід виконаним."); return; }
    if (type === "complete" && isAdditional && additionalError(workDetails)) {
      setError(additionalError(workDetails));
      return;
    }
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
    setAdditionalConflict(false);
    setError(null);
  }

  function setActionField(field, value) {
    setActionForm((prev) => ({ ...prev, [field]: value }));
  }

  const actualInput = actionForm.actualCount ?? defaultActualCount;
  const completionWork = workDetails && actionForm.minutes !== undefined
    ? additionalDetails({ ...workDetails, minutes: actionForm.minutes })
    : workDetails;
  const completionError = isAdditional ? additionalError(completionWork, actualInput) : "";
  async function runAction() {
    const confirm = guidanceAction("event.complete");
    if (moveDateInput.current?.reportValidity() === false) return;
    if (!eventId || !actionDialog) return;
    setSaving(true);
    setError(null);
    const type = actionDialog;
    const confirmChange = guidanceAction("event.change");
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
          ...(isAdditional && (workChanged || actionForm.minutes !== undefined)
            ? { extra_work: completionWork, specialist_recipient_id: recipientId } : {}),
          ...(recoveryEditable
            ? {
                recovery: {
                  ...recoveryBody,
                  confirmed:
                    isIndividualRecovery(eventData)
                      ? Number(actionForm.actualCount ?? defaultActualCount) ===
                        1
                        ? [eventData.respondent_id]
                        : []
                      : actionForm.confirmed || [],
                },
              }
            : {}),
          result: actionForm.result || undefined,
          actual_count: actualInput !== "" ? Number(actualInput) : isAdditional || isTraining ? null : undefined,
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
      if (type === "complete" && saved?.status === "completed") confirm({ event: eventId });
      if (saved?.id && (type === "postpone" || type === "cancel")) confirmChange({ event: saved.id });
      setActionDialog(null);
      onSaved?.(saved);
      onClose();
    } catch (err) {
      if (isAdditional && err.status === 409 && /^(Запис змінився|Цю команду вже використано)/.test(err.message)) {
        setAdditionalConflict(true);
      }
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const invalidAttendance = actualInput === "" || !validRecoveryAttendance(Number(actualInput), individualRecovery, actionForm.confirmed);
  const actType = ACTIVITY_TYPES.find((a) => a.value === activity);
  const displayId = eventId?.slice(0, 8) || "—";
  const errorNotice = error && (
    <div className="ef-error" ref={errorRef} role="alert" tabIndex={-1}>
      {error}
      {isAdditional && additionalConflict && <button type="button" className="text-btn" onClick={() => {
        const reload = () => {
          closeAction();
          resetAdditional();
          setEventRetry(n => n + 1);
        };
        if (actionDialog) reload();
        else leaveProfile(reload);
      }}>{actionDialog ? "Відкинути ввід і завантажити чинну редакцію" : "Завантажити чинну редакцію"}</button>}
      {isRecovery && profileConflict && <button type="button" className="text-btn" onClick={() => leaveProfile(() => {
        stopCorrection();
        setProfileRetry(n => n + 1);
      })}>Завантажити чинну редакцію</button>}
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

  if (eventData?.calendar_only)
    return (
      <>
        <div className="scrim" onClick={onClose} />
        <aside className="drawer">
          <div className="drawer-head">
            <h2>Захід у календарі</h2>
            <GuideTrigger topic="calendar" capabilities={{}} />
            <button
              className="drawer-close"
              aria-label="Закрити"
              onClick={onClose}
            >
              ×
            </button>
          </div>
          <div className="drawer-body">
            <StatusBadge status={status} />
            <h3>{additionalLabel(eventData) || actType?.full}</h3>
            {eventData.received_subtype && <p>Ви — отримувач цього заходу.</p>}
            <p>
              {formatPlanningDate(date)} · {startTime || "Час не вказано"}{" "}
              {endTime && "– " + endTime}
            </p>
            <p>{targetUnit}</p>
            <p>{content}</p>
            <p>Виконавець · {pickerLabel(eventData.psychologist)}</p>
          </div>
        </aside>
      </>
    );
  return (
    <>
      <div className="scrim" onClick={() => leaveProfile(onClose)} />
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
            <GuideTrigger
              topic={activity === "screening" ? "screening" : activity === "spd" ? "group"
                : isRecovery || isAdditional ? "recovery-work" : isTraining && workspaceEnabled ? "training" : "calendar"}
              capabilities={{
                eventCreate: isNew && !loading,
                scheduleStaff: canSchedule,
                eventMove: !!eventData && isActive && !isReadOnly,
                eventComplete: !!eventData && isActive && !isReadOnly && !individualCare && !calendarEntryOnly,
                screeningAssign: screening && !!testRespondent && !eventData?.is_archived && eventData?.status !== "cancelled",
                eventCorrect: status === "completed" && !!(recoveryEditable || (isAdditional && eventData?.can_archive_professional)),
              }}
            />
            {!isNew && <StatusBadge status={status} />}
            <GuideSlot goals="report" number={3} enabled={fromReport} target="event.report"
              action="Перевірте цей захід. Натисніть «До звіту», щоб повернутися до показника." />
            <button
              data-guide={fromReport ? "event.report" : undefined}
              className={fromReport ? "btn ghost small" : "drawer-close"}
              aria-label={fromReport ? undefined : "Закрити панель заходу"}
              data-dialog-cancel={fromReport || undefined}
              onClick={() => leaveProfile(onClose)}
            >
              {fromReport ? "До звіту" : "×"}
            </button>
          </div>
        </div>

        {/* ── BODY ── */}
        <div className="drawer-body">
          <GuideSlot ambient goals="event-update event" number={2} enabled={!!eventData && !isNew} record="event" recordId={eventId}
            action={isActive && !isReadOnly && !eventData.is_archived
              ? "Щоб перенести захід, виберіть «Перенести» й укажіть новий час і причину. Для скасування заходу вкажіть причину й підтвердьте «Скасувати захід»."
              : "Звірте поточний статус. Дії залежать від стану заходу та ваших прав."} />
          <GuideSlot goals="work" number={3} enabled={!!eventData && !loading}
            action="Ви відкрили захід. Звірте дату й поточний статус." />
          <GuideSlot ambient goals="event screen group recovery other training" number={2} enabled={isNew && !loading && (!content.trim() || !!error || !!chooseActivity)}
            target={!error ? chooseActivity ? "event.type." + goalActivity : "event.content" : undefined}
            action={error ? "Виправте помилку, зазначену у формі, та повторіть ту саму дію."
              : chooseActivity ? `Оберіть вид заходу «${activityLabel}».`
              : "Звірте дату й учасників. Вкажіть «Зміст заходу»."}
            expected={!error ? "Після збереження відкриється календар або список." : undefined} />
          <CaseLink kind="event" id={eventId} onOpen={onClose} />
          {eventData?.activity_type === "adaptation" && adaptationLink?.eventId === eventData.id && (
            <button
              className="btn ghost"
              onClick={() => {
                onClose();
                const path = adaptationStagePath(adaptationLink.period_id, adaptationLink.stage_id);
                if (path === location.pathname + location.search) return;
                const samePeriod = location.pathname === path.split("?")[0];
                navigate(path, {
                  replace: samePeriod,
                  state: samePeriod ? location.state : {
                    returnTo: location.pathname + location.search,
                    returnState: location.state,
                    eventId: eventData.id,
                  },
                });
              }}
            >
              До етапу адаптації
            </button>
          )}
          {individualCare && (
            <button
              className={eventData.status === "planned" && !eventData.is_archived
                ? "btn primary ef-care-visit-entry"
                : "btn secondary"}
              onClick={() => leaveProfile(() => {
                (onNavigateAway || onClose)();
                navigate(`/care/visits/${eventData.id}`, {
                  state: {
                    fromEvent: true,
                    returnTo: location.pathname + location.search,
                    returnState: location.state,
                  },
                });
              })}
            >
              Запис прийому
            </button>
          )}
          {eventData && !eventData.respondent_id &&
            (eventData.activity_type === "spd" || (!groupMethod && screening)) ? (
              <GroupStudyProtocol key={eventData.id} event={eventData} sourceMethod={groupMethod} />
            ) : groupMethod && (eventData || error) ? (
              <p role="alert">Запис недоступний.</p>
            ) : null}
          <GuideSlot ambient goals="screen" number={3} record="event" recordId={eventId} bindRecord
            enabled={!!eventData && screening && !!(eventData.respondent_id || eventData.participants?.length) && !returnedScreenResult && !eventData.is_archived && eventData.status !== "cancelled"}
            detailsTopic="screening"
            target={confirmedScreenResult ? undefined : !testRespondent ? "screen.person" : "screen.assign"}
            action={confirmedScreenResult ? "Результат збережено. Дочекайтеся оновлення блоку «Внесено за цим заходом»."
              : testRespondent ? "Звірте ім’я учасника. Оберіть «Призначити тестування» або «Внести результат із бланка»."
              : "Виберіть учасника цього заходу."} />
          {screening && lostTestPerson && (
            <p role="status">Обраний учасник більше не бере участі в заході.</p>
          )}
          {eventData &&
            !individualCare &&
            !eventData.is_archived &&
            eventData.status !== "cancelled" &&
            (eventData.respondent_id || eventData.participants?.length > 0) && (
              <div className={screening ? "training-event-context screening-actions" : "training-event-context"}>
                {screening && !multipleTestParticipants && !lostTestPerson && (
                  <strong className="screening-person" ref={screeningPerson} tabIndex={-1}>
                    {eventData.respondent_name || pickerLabel(eventData.participants?.[0]?.user) || "Індивідуальний скринінг"}
                  </strong>
                )}
                {(multipleTestParticipants || lostTestPerson) && (
                  <label>
                    Респондент
                    <select
                      className="select"
                      data-guide={screening ? "screen.person" : undefined}
                      ref={screening ? screeningPerson : undefined}
                      value={testRespondent || ""}
                      onChange={(e) => setTestPerson(e.target.value)}
                    >
                      <option value="">Оберіть учасника</option>
                      {eventData.respondent_id && !eventData.participants?.some((p) => p.user_id === eventData.respondent_id) &&
                        <option value={eventData.respondent_id}>{eventData.respondent_name}</option>}
                      {eventData.participants?.map((p) => (
                        <option key={p.user_id} value={p.user_id}>
                          {pickerLabel(p.user)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <button
                  type="button"
                  className={screening ? "btn primary small" : "btn ghost small"}
                  data-guide={screening ? "screen.assign" : undefined}
                  disabled={!testRespondent}
                  onClick={() => leaveProfile(() => {
                    const query = new URLSearchParams({
                      event: eventId,
                      respondent: testRespondent,
                      new: "1",
                    });
                    openEventTest(`/questionnaires?${query}`, testRespondent);
                  })}
                >
                  Призначити тестування
                </button>
                {onScreeningResult && eventData.activity_type === "screening" && (
                  <button type="button" className="btn ghost small" disabled={!testRespondent}
                    onClick={() => onScreeningResult(eventData, testRespondent)}>
                    Внести результат із бланка
                  </button>
                )}
              </div>
            )}
          {workspaceEnabled && !isNew && activity === "ppsp" && (
            <div className="training-event-context">
              <span>Заняття ППсП</span>
              <button
                type="button"
                className="btn ghost small"
                onClick={() => leaveProfile(() => {
                  (taskOrigin ? onNavigateAway : onClose)();
                  const inJournal = location.pathname === "/planning/ppsp";
                  const query = new URLSearchParams(inJournal ? location.search : "");
                  query.set("event", eventId);
                  navigate(`/planning/ppsp?${query}`, {
                    replace: inJournal,
                    state: inJournal && !taskOrigin ? location.state : {
                      trainingReturn: location.pathname + location.search,
                      returnState: location.state,
                      ...(taskOrigin ? { trainingTask: taskOrigin } : {}),
                    },
                  });
                })}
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
                  {eventData?.is_archived ? "Захід в архіві." : status === "cancelled" ? "Захід скасовано." : "Захід завершено."}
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
                  <div className="field ef-date-field">
                    <label className="field-label" htmlFor="plan-event-date">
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
                    </label>
                    <DateField inputRef={eventDateInput} id="plan-event-date"
                      value={date}
                      onChange={(v) => setDate(v)}
                      disabled={isReadOnly}
                    />
                  </div>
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
                      value={calendarEntryOnly ? "" : endTime}
                      onChange={(e) => setEndTime(e.target.value)}
                      disabled={isReadOnly || calendarEntryOnly}
                    />
                  </label>
                </div>

                {canSchedule && (
                  <div role="group" aria-labelledby="plan-event-assignees" className="field" style={{ marginTop: 10 }}>
                    <span id="plan-event-assignees" className="field-label">Відповідальні психологи</span>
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
                          <label className="check-row" key={p.id}>
                            <input
                              type="checkbox"
                              checked={on}
                              disabled={isReadOnly || (on && psychologistIds.length === 1)}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                const update = () => setPsychologistIds(prev => checked
                                  ? [...prev, p.id]
                                  : prev.filter(id => id !== p.id));
                                if (!isAdmin && isNew && isAdditional && checked && p.id !== currentUser?.id) leaveProfile(update);
                                else update();
                              }}
                            />
                            <span className="planning-assignee-name">
                              <span className="checkbox-title">
                                {[p.last_name, p.first_name, p.patronymic].filter(Boolean).join(" ") || p.username}
                              </span>
                              <small className="checkbox-desc">{p.username}</small>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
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
                        data-guide={"event.type." + a.value}
                        aria-checked={activity === a.value}
                        aria-disabled={isReadOnly || recoveryTargetLocked}
                        tabIndex={isReadOnly || recoveryTargetLocked ? -1 : 0}
                        onKeyDown={(e) => {
                          if (
                            a.value !== activity && !isReadOnly && !recoveryTargetLocked &&
                            (e.key === "Enter" || e.key === " ")
                          ) {
                            e.preventDefault();
                            selectActivity(a.value);
                          }
                        }}
                        className={
                          "activity-cell" +
                          (activity === a.value ? " on" : "") +
                          (isReadOnly || recoveryTargetLocked ? " disabled" : "")
                        }
                        onClick={() => a.value !== activity && !isReadOnly && !recoveryTargetLocked && selectActivity(a.value)}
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

              {isAdditional && !calendarEntryOnly && (
                <AdditionalWorkFields extra={extra} onExtra={setExtra} recipient={recipient} onRecipient={setRecipient}
                  event={eventData} saving={saving} readOnly={isReadOnly} reason={correctionReason}
                  onReason={setCorrectionReason} count={correctedCount} onCount={setCorrectedCount}
                  changed={correctionChangedWork} onCorrect={correctAdditional} onCancel={() => leaveProfile(resetAdditional)}
                  onEdit={() => {setCorrectedCount(String(eventData.actual_count ?? "")); setCorrectionReason("");}} />
              )}
              {/* ── БЛОК 2: Зміст ── */}
              <div className="ef-block">
                <div className="ef-block-label">Зміст і об'єкт</div>
                {isRecovery && <fieldset className="recovery-format" disabled={isReadOnly || recoveryTargetLocked}>
                  <legend>Формат зустрічі</legend>
                  {[["individual","Індивідуальна"],["group","Групова"]].map(([value,label]) =>
                    <label className="check-row" key={value}><input type="radio" name="recovery-format" checked={individualRecovery === (value === "individual")}
                      disabled={value === "individual" && people.length > 1} onChange={() => leaveProfile(() => setRecoveryFormat(value))}/>{label}</label>)}
                </fieldset>}
                {isRecovery && status === "completed" && <div className="recovery-outcome">
                  <strong>Загальний результат для календаря</strong>
                  <p>{eventData.result || "Результат не внесено."}</p>
                </div>}
                <label className="field">
                  <span className="field-label">Зміст заходу</span>
                  <textarea data-guide="event.content"
                    className="textarea"
                    rows={3}
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    disabled={isReadOnly}
                  />
                </label>
                <Audience {...(isAdditional ? { className: "additional-audience" } : {})}>
                  {isAdditional && <summary>Підрозділ та учасники{targetUnit && " · " + targetUnit}</summary>}
                <div className="row-2" style={{ marginTop: 8 }}>
                  <label className="field">
                    <span className="field-label">Підрозділ / місце</span>
                    <input
                      className="input"
                      list={activity === "ppsp" ? unitListId : undefined}
                      value={targetUnit}
                      onChange={(e) => setTargetUnit(e.target.value)}
                      disabled={isReadOnly || recoveryTargetLocked}
                    />
                    {activity === "ppsp" && (
                      <datalist id={unitListId}>
                        {trainingUnits?.map((unit) => <option key={unit} value={unit} />)}
                      </datalist>
                    )}
                  </label>
                  <div className="field">
                    {people.length > 0 && (
                      <span className="field-label">Кого стосується захід{people.length > 1 && ` · ${people.length} осіб`}</span>
                    )}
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
                            {!isReadOnly && !(recoveryTargetLocked && individualRecovery) && (
                              <button
                                type="button"
                                aria-label={`Прибрати зі складу: ${r.label}`}
                                onClick={() => {
                                  const remove = () => setPeople(prev => prev.filter(x => x.id !== r.id));
                                  if (isRecovery && individualRecovery) leaveProfile(remove);
                                  else remove();
                                }}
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

                    {!isReadOnly && !(isRecovery && individualRecovery && people.length) && (
                      <RespondentPicker
                        label={people.length ? "Додати ще людину" : "Кого стосується захід"}
                        required={false}
                        pageSize={50}
                        excludeIds={people.map((person) => person.id)}
                        hint={isRecovery ? (individualRecovery ? "Оберіть людину, для якої плануєте зустріч." : "Якщо імена невідомі, вкажіть підрозділ або планову кількість осіб.") : "Для індивідуального заходу оберіть людину. Для поіменної групи додайте учасників. Для всього підрозділу заповніть «Підрозділ / місце»."}
                        onSelectPerson={(person) => {
                          const add = () => {
                            if (isRecovery) setRecoveryFormat(individualRecovery ? "individual" : "group");
                            if (!isTraining && !people.length && person.personnel_category) setCategory(person.personnel_category);
                            setPeople((prev) => [...prev, { id: person.id, label: respondentLabel(person) }]);
                          };
                          if (isRecovery && individualRecovery) leaveProfile(add);
                          else add();
                        }}
                      />
                    )}
                  </div>
                </div>

                {((!["recovery", "other", "screening"].includes(activity) &&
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
                      Якщо є направлення, укажіть кадровика, якому передають довідку за результатами ППВ або ПсС.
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
                      Вкажіть, скільки людей плануєте охопити.
                    </div>
                  </label>
                )}

                <div className="field" style={{ marginTop: 10 }}>
                  <span className="field-label">
                    Категорія особового складу
                  </span>
                  {isAdditional || isTraining ? (
                    <select className="select" aria-label="Категорія особового складу" value={category} disabled={isReadOnly} onChange={e => setCategory(e.target.value)}>
                      <option value="">Не вказано</option>
                      {PERSONNEL_CATEGORIES.filter(c => !c.extended || currentUser?.extended_categories_enabled || category === c.value)
                        .map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
                    </select>
                  ) : (
                  <div
                    className="radio-group"
                    role="radiogroup"
                    aria-label="Категорія особового складу"
                    style={{
                      marginTop: 4,
                      gridTemplateColumns: "repeat(2, 1fr)",
                    }}
                  >
                    {PERSONNEL_CATEGORIES.filter(
                      (c) =>
                        !c.extended ||
                        currentUser?.extended_categories_enabled ||
                        category === c.value,
                    ).map((c) => (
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
                  </div>)}
                </div>
                </Audience>
              </div>

              {isRecovery && !calendarEntryOnly && (
                !profileState ? <p role="status">Завантаження професійного запису…</p>
                : profileState.error ? <p className="hint" role="alert">{profileState.error} {!profileState.denied && <button type="button" className="text-btn" onClick={() => setProfileRetry(n => n+1)}>Повторити</button>}</p>
                : newProfile && !recoveryEditable ? <p className="hint">Професійний запис доступний для перегляду.</p>
                : <RecoveryFields data={profileData} onChange={changeProfile}
                    disabled={saving || !recoveryEditable || (status === "completed" && !correctingProfile)}
                    individual={individualRecovery} completed={status === "completed"} history={profile?.history} people={people}
                    canCorrect={status === "completed" && recoveryEditable} editing={correctingProfile}
                    changed={correctionChanged} onEdit={() => setCorrectingProfile(true)}
                    onCancelEdit={() => leaveProfile(stopCorrection)} onCorrect={correctRecovery} />
              )}
              {/* ── Що внесено за цим заходом ── */}
              {!isNew && hasLinked && (
                  <div className="ef-block">
                    <GuideSlot ambient goals="screen" number={5} record="event" recordId={eventId}
                      enabled={!!returnedScreenResult} target="screen.saved"
                      action={isActive
                        ? "Перевірте результат і внесіть дані решти учасників. Після проведення заходу натисніть «Виконано» й укажіть фактичну кількість."
                        : "Перевірте результат у блоці «Внесено за цим заходом»."} />
                    <div ref={resultHeading} tabIndex={-1} className="ef-block-label">Внесено за цим заходом</div>
                    <ul className="event-linked-records">
                      {results.items.map((r) => (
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
                                id={"event-attempt-" + r.attempt_id}
                                data-guide={r === returnedScreenResult ? "screen.saved" : undefined}
                                type="button"
                                className="text-btn"
                                onClick={() => leaveProfile(() =>
                                  openEventTest(`/questionnaires/${r.attempt_id}`, r.respondent?.id, true)
                                )}
                              >
                                {r.methodic?.short_name || r.methodic?.name}
                              </button>
                            ) : eventData.activity_type === "screening" && onScreeningResult ? (
                              <button id={"event-result-" + r.id} type="button" className="text-btn"
                                data-guide={r === returnedScreenResult ? "screen.saved" : undefined}
                                onClick={() => onScreeningResult(eventData, r.respondent?.id, r.id)}>
                                {r.methodic?.short_name || r.methodic?.name}
                              </button>
                            ) : (
                              r.methodic?.short_name || r.methodic?.name
                            )}
                            {screening && multipleTestParticipants && r.respondent && (
                              <small className="sub" style={{ display: "block" }}>{personLabel(r.respondent)}</small>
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
                      </ul>
                    <RecordPager records={results} label="Тестування" />
                    <ul className="event-linked-records">
                      {interviews.items.map((iv) => (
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
                      </ul>
                    <RecordPager records={interviews} label="Бесіди" />
                    <ul className="event-linked-records">
                      {certificates.items.map((c) => (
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
                    <RecordPager records={certificates} label="Довідки ППВ" />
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
                      <KyivDeadlineField inputRef={deadlineDateInput} value={deadline} onChange={setDeadline} disabled={isReadOnly} required />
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
                            {fmtKyivDateTime(h.created_at)}
                          </span>
                          <span className="ef-history-type">
                            {EVENT_HISTORY_LABELS[h.event_type] || h.event_type}
                          </span>
                          <span className="ef-history-desc">
                            {formatEventHistoryDescription(h)}
                            {isAdditional && h.description?.startsWith("Уточнено облік") && h.schedule_change?.details &&
                              additionalChanges(h.schedule_change.details).map(line => <small className="additional-history-change" key={line}>{line}</small>)}
                            {h.schedule_change?.details &&
                              (() => {
                                const { before, after } =
                                  h.schedule_change.details;
                                return (
                                  (before.date !== after.date ||
                                    before.start !== after.start ||
                                    before.end !== after.end) && (
                                    <small style={{ display: "block" }}>
                                      {formatPlanningDate(before.date)} {before.start?.slice(0, 5)}–
                                      {before.end?.slice(0, 5)} → {formatPlanningDate(after.date)}{" "}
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
            <div className={isNew ? "ef-footer-actions ef-create-actions" : "ef-footer-actions"}>
              {/* Нова форма */}
              {isNew && (
                <>
                  <GuideSlot ambient goals="event screen group recovery other training" number={2} enabled={!!content.trim() && !error && !saving && !chooseActivity} target="event.plan"
                    action="Звірте дату, вид заходу й учасників. Натисніть «Запланувати»." />
                  <button
                    className="btn ghost"
                    onClick={() => leaveProfile(onClose)}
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
                    data-guide="event.plan"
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
                    onClick={() => leaveProfile(onClose)}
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
                    onClick={() => leaveProfile(onClose)}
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
                  <GuideSlot ambient goals={isTraining ? "training" : isAdditional ? "other" : "recovery"} number={4}
                    enabled={!individualCare && (isTraining || isAdditional || isRecovery) && !calendarEntryOnly}
                    record="event" recordId={eventId} bindRecord
                    target={recoveryWaiting || additionalBlocker || (isRecovery && invalidMinutes) || saving ? undefined : "event.complete"}
                    action={saving ? "Зачекайте, поки збережуться зміни."
                      : recoveryWaiting ? (profile?.error ? "Перевірте повідомлення в блоці «Професійний запис відновлення»." : "Дочекайтеся завантаження професійного запису.")
                        : isRecovery && invalidMinutes ? "Вкажіть цілу тривалість від 1 до 1440 хвилин або залиште поле порожнім."
                          : additionalBlocker || (isAdditional
                            ? "Звірте вид і підставу. Відома тривалість може бути від 0 до 1440 хвилин. Невідому залиште порожньою. Натисніть «Виконано»."
                            : isRecovery ? "Звірте присутніх. Відому тривалість вкажіть від 1 до 1440 хвилин. Невідому залиште порожньою. Натисніть «Виконано»."
                            : "Звірте дані про проведене заняття і натисніть «Виконано».")} />
                  {!individualCare && <button data-guide="event.complete"
                    className="btn primary"
                    onClick={() => openAction("complete")}
                    disabled={saving || recoveryWaiting}
                  >
                    ✓ Виконано
                  </button>}
                </>
              )}

              {/* Завершений / скасований */}
              {!isNew && isFinal && !eventData?.is_archived && (
                <>
                  {(!["recovery", "other"].includes(activity) || eventData.can_archive_professional) && (
                    <button className="btn ghost small" onClick={() => openAction("archive")} disabled={saving}>
                      Архівувати
                    </button>
                  )}
                  <div style={{ flex: 1 }} />
                  <button
                    className="btn ghost"
                    onClick={() => leaveProfile(onClose)}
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
                  <button className="btn ghost" onClick={() => leaveProfile(onClose)}>
                    Закрити
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </aside>

      {discard && <ConfirmDialog title={isAdditional ? "Відкинути зміни обліку?" : "Відкинути зміни професійного запису?"}
        confirmText="Відкинути зміни" cancelText="Продовжити редагування" danger onCancel={() => setDiscard(null)}
        onConfirm={() => {
          setDiscard(null);
          if (isAdditional) resetAdditional();
          else { setProfileDirty(false); setProfileData(profile?.data || {}); }
          discard();
        }} />}
      {/* ── ДІАЛОГИ ── */}
      {actionDialog === "complete" && (
        <ConfirmDialog
          className="planning-confirm"
          title="Позначити захід виконаним"
          confirmText="✓ Виконано"
          disabled={
            saving ||
            (isRecovery && (invalidAttendance || !profile || !!profile.error)) ||
            Boolean(completionError)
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
            <span className="field-label">{isAdditional && extra?.kind === "children" ? "Фактична кількість дітей" : "Фактична кількість осіб"}</span>
            <input
              className="input"
              type="number"
              min="0"
              style={{ maxWidth: 120 }}
              aria-label={isAdditional && extra?.kind === "children" ? "Фактична кількість дітей" : "Фактична кількість осіб"} max={isRecovery && individualRecovery ? 1 : undefined}
              value={actionForm.actualCount ?? defaultActualCount}
              onChange={(e) => setActionField("actualCount", e.target.value)}
            />
            <div className="hint">
              {activity === "recovery"
                ? isIndividualRecovery(eventData)
                  ? "1 — респондент був присутній, 0 — не був."
                  : "Вкажіть фактичну кількість, включно з присутніми без поіменної відмітки."
                : isTraining ? "Якщо явку повністю відмічено в журналі ППсП, залиште поле порожнім. Кількість буде взято з журналу. Для неповного списку вкажіть загальну кількість, якщо вона відома."
                : isAdditional ? "Якщо кількість невідома, залиште поле порожнім."
                : isSinglePerson
                  ? "Захід на одну людину."
                  : countIsKnown
                    ? `Підставлено за переліком учасників (${knownCount}). Змініть, якщо хтось не прийшов.`
                    : "Скільки людей фактично охоплено."}
            </div>
          </label>
          {isAdditional && workDetails && <label className="field">
            <span className="field-label">Фактична тривалість, хв</span>
            <input className="input additional-number" type="number" min="0" max="1440"
              value={actionForm.minutes ?? workDetails.minutes ?? ""}
              onChange={e => setActionField("minutes", e.target.value)} />
          </label>}
          {completionError && <p role="alert" className="ef-error">{completionError}</p>}
          {isRecovery && actualInput !== "" && invalidAttendance && <p className="ef-error" role="alert">{individualRecovery ? "Вкажіть 0 або 1." : "Фактична кількість має бути цілою та охоплювати всіх позначених учасників."}</p>}
          {recoveryEditable &&
            !isIndividualRecovery(eventData) && (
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
          className="planning-confirm"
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
            Було: {formatPlanningDate(eventData.date)} ·{" "}
            {eventData.start_time
              ? eventData.start_time.slice(0, 5) +
                "–" +
                (eventData.end_time?.slice(0, 5) || "…")
              : "без часу"}
          </p>
          <div className="field">
            <label className="field-label" htmlFor="plan-move-date">Нова дата (необов'язково)</label>
            <DateField
              inputRef={moveDateInput} id="plan-move-date" value={actionForm.newDate || ""}
              onChange={(v) => setActionField("newDate", v)}
            />
          </div>
          {!actionForm.newDate && (
            <p className="hint">
              Без нової дати зустріч залишиться на {formatPlanningDate(eventData.date)}.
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
            <fieldset className="form-choices">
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
                  />
                  <span>{respondentLabel(u)}</span>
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
          className="planning-confirm"
          title="Скасувати захід?"
          cancelText="Назад"
          confirmText="Скасувати захід"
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
          className="planning-confirm"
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
          className="planning-confirm"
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
