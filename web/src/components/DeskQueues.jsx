import { useEffect, useId, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { adaptation, careCertificates, tasks } from "../api/index.js";
import { useUrlParams } from "../hooks/useListView.js";
import { useScrollFloor } from "../hooks/useScrollFloor.js";
import { GuideSlot } from "../help/Guidance.jsx";
import useAdaptationQueue from "../hooks/useAdaptationQueue.js";
import useWorkQueue from "../hooks/useWorkQueue.js";
import useRetryLoad from "../lib/use-retry-load.js";
import { AdaptationQueueList, AdaptationRegisterList } from "./Adaptation.jsx";
import { CareRegistrationQueueList } from "./CareCertificates.jsx";
import { TestingQueue } from "./WorkQueue.jsx";
import "./desk-queues.css";

// Keep the tools in the other column on desktop. In one column they precede
// the queue so they never move with its rows, even when the queue is empty.
export function DeskTools({ children, className, label }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return <aside className={className}>
    <button type="button" className="desk-tools-toggle btn ghost" aria-expanded={open}
      aria-controls={id} onClick={() => setOpen(!open)}>{label}</button>
    <div id={id} className="desk-tools" data-open={open}>{children}</div>
  </aside>;
}

const noRegistrations = async () => [];
const overdueTasks = async () => (await tasks.worklist({ group: "overdue", view: "list" })).total;

function TaskLink() {
  // This is the Tasks page's filter, including its rules for subtasks.
  // The workday's “Поручення” has a different scope.
  const { lastSuccess: count, loading, error, retry } = useRetryLoad(overdueTasks);
  useEffect(() => {
    window.addEventListener("oscar:day-updated", retry);
    return () => window.removeEventListener("oscar:day-updated", retry);
  }, [retry]);
  const link = useRef(null);
  function repeat(event) {
    // The retry disappears on click. Keep keyboard focus on this destination,
    // never move it when the network answers.
    if (document.activeElement === event.currentTarget) link.current.focus({ preventScroll: true });
    retry();
  }
  return <div className="desk-tasks">
    <Link ref={link} to="/tasks?group=overdue">
      <strong>Задачі <span aria-hidden="true">↗</span></strong>
      <DeskCount label="Прострочені" count={count} pending={loading} error={error} />
    </Link>
    {!loading && (error || count == null) &&
      <button type="button" className="text-btn" onClick={repeat} aria-label="Повторити завантаження задач">Повторити</button>}
  </div>;
}

// App keys the workspace by verified user and permissions. A pending number
// belongs to that scope only and cannot outlive even a transient read error.
function DeskCount({ label, count, pending, error }) {
  if (error || (!pending && count == null)) {
    return <span className="desk-unavailable" role="status">Не завантажено</span>;
  }
  const updating = pending && count != null;
  return <span>{label}
    {updating && <span className="sr-only">Оновлення · попереднє значення </span>}
    <b className="desk-count" aria-busy={pending || undefined} data-urgent={count > 0}
      title={updating ? "Оновлення · попереднє значення" : undefined}>
      {count ?? "…"}
    </b>
  </span>;
}

// The old dashboard saved only queue_view/queue_page or a return hash.
// A named panel takes precedence once the reader chooses another queue.
function activePanel(params, location) {
  if (location.hash === "#care-registration") return "care";
  const requested = params.get("desk");
  if (["work", "tests", "adapt", "care", "register"].includes(requested)) return requested;
  if (location.state?.adaptationQueue) return "adapt";
  return params.has("queue_view") || params.has("queue_page") ? "tests" : "work";
}

export default function DeskQueues({ children, day, currentUser }) {
  const location = useLocation();
  const [params, edit] = useUrlParams();
  const active = activePanel(params, location);
  const panel = useId();
  const area = useRef(null), selector = useRef(null);
  useScrollFloor(area, { selector });
  const tests = useWorkQueue({ compact: true, desk: true });
  const stages = useAdaptationQueue({ desk: true, active: active === "adapt", initiallyOpen: true });
  // /users/me and both pending endpoints use the same registrar appointment.
  // Show both destinations before the first response, including zero counts.
  const registrar = currentUser?.role === "psychologist" && currentUser.calendar_registrar;
  const scans = useRetryLoad(registrar || active === "register" ? adaptation.pending : noRegistrations);
  const certificates = useRetryLoad(registrar || active === "care" ? careCertificates.pending : noRegistrations);
  function choose(key) {
    if (key === active) return;
    edit((next) => next.set("desk", key), undefined, { replace: false });
  }
  function control(key, title, detail) {
    return <button key={key} type="button" aria-pressed={active === key}
      data-guide={key === "work" ? "desk.work" : undefined} aria-controls={panel} onClick={() => choose(key)}>
      <strong>{title}</strong>
      {detail}
    </button>;
  }
  function registry(key, title, request) {
    if (!registrar && active !== key) return null;
    return control(key, title,
      <DeskCount label="До реєстрації" count={request.data?.length} pending={request.loading} error={request.error} />);
  }
  return <>
    {day && <GuideSlot ambient goals="work" number={2} target={active === "work" ? "day.period" : "desk.work"}
      action="Виберіть розділ і відбір. Щоб продовжити роботу, відкрийте потрібний запис." />}
    <div ref={selector} className="desk-switch" role="group" aria-label="Розділи робочого столу">
      {control("work", "Моя робота", day
        ? <DeskCount label="Прострочені заходи" count={day.lastSuccess?.overdue_total}
            pending={!day.data && !day.error} error={day.error} />
        : <span>Заходи й задачі</span>)}
      {control("tests", "Тестування",
        <DeskCount label="Очікують висновку" count={tests.counts?.pending} pending={tests.pending} error={tests.error} />)}
      {control("adapt", "Строки адаптації",
        <DeskCount label="Прострочені етапи" count={stages.response?.data?.overdue_total}
          pending={stages.pending} error={stages.error} />)}
      <TaskLink />
      {registry("register", "Довідки адаптації", scans)}
      {registry("care", "Довідки Г.IX", certificates)}
    </div>
    <div ref={area} id={panel} className="desk-panel">
      {active === "work" && children}
      {active === "tests" && <TestingQueue queue={tests} />}
      {active === "adapt" && <AdaptationQueueList queue={stages} />}
      {active === "care" && <CareRegistrationQueueList request={certificates} showEmpty />}
      {/* Keep entered registration fields across desk switches. */}
      <div hidden={active !== "register"}>
        <AdaptationRegisterList request={scans} active={active === "register"} />
      </div>
    </div>
  </>;
}
