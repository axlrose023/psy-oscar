import { useCallback, useContext, useId, useLayoutEffect, useRef, useState } from "react";
import { GuidanceContext, GuidanceDrawer, useGuidance } from "./guidance-context.js";
import { useGuide } from "./guide-context.js";
import { acceptGuidance, guidanceText, sameRecords } from "./guidance.js";
import "./guidance.css";

const layers = ".drawer:not(.dossier-full-page), .oscar-ready-drawer";
const confirmations = ".confirm-dialog, .confirm-card, .test-modal";

function visibleSlot(element) {
  if (!element.isConnected || element.parentElement?.closest("[hidden], [inert]")) return false;
  const details = element.closest("details:not([open])");
  if (details && !details.querySelector(":scope > summary")?.contains(element)) return false;
  let parent = element.parentElement;
  while (parent && getComputedStyle(parent).display === "contents") parent = parent.parentElement;
  return !!parent?.getClientRects().length;
}

export function GuidanceProvider({ children, overlay, environment, articleOpen }) {
  const [run, setRun] = useState(null);
  const [points, setPoints] = useState([]);
  const token = run?.token;
  const register = useCallback((point) => {
    setPoints((old) => [...old, point]);
    return () => setPoints((old) => old.filter((item) => item !== point));
  }, []);
  const track = useCallback((operation) => (records = {}) => {
    if (token) setRun((current) => acceptGuidance(current, token, operation, records));
  }, [token]);
  const bind = useCallback((kind, id) => {
    setRun((current) => !current || current.records[kind] || !id ? current : {
      ...current, records: { ...current.records, [kind]: id },
    });
  }, []);

  const allowed = run && (!run.goal.requires || environment.capabilities[run.goal.requires] === true);
  const top = overlay?.isConnected ? overlay : null;
  const blocked = top?.matches(confirmations);
  const winner = allowed && !blocked && !articleOpen
    ? points.reduce((selected, point) => {
      if (!visibleSlot(point.element) ||
          (top && !top.contains(point.element)) ||
          (!top && point.element.closest(layers)) ||
          !sameRecords(run.records, point.records)) return selected;
      return !selected || point.priority >= selected.priority ? point : selected;
    }, null) : null;

  const value = {
    run, allowed, register, track, bind, active: winner?.id,
    selectStage(period, stage) {
      setRun((current) => {
        if (current?.goal.id !== "adapt" || !sameRecords(current.records, { period }) ||
            current.records.stage === stage) return current;
        const confirmed = { ...current.confirmed };
        delete confirmed["stage.save"];
        return { ...current, records: { ...current.records, period, stage }, confirmed };
      });
    },
    start(goal, records = {}, confirmed = {}) { setRun({ token: Symbol(), goal, records, confirmed, collapsed: false }); },
    collapse(collapsed) { setRun((current) => current && { ...current, collapsed }); },
    finish() { setRun(null); },
  };

  return <GuidanceContext.Provider value={value}>{children}</GuidanceContext.Provider>;
}

export function GuideSlot({
  goals, step, number = 1, action, expected, target, targetScope, priority = 10, enabled = true,
  record, recordId, person, visit, event, bindRecord = false, detailsTopic,
  capabilities,
}) {
  const id = useId();
  const element = useRef(null);
  const hint = useRef(null);
  const flow = useGuidance();
  const guide = useGuide();
  const drawer = useContext(GuidanceDrawer);
  const { register, bind } = flow || {};
  const run = flow?.run;
  const matches = flow?.allowed && enabled && !drawer?.hidden && (goals === "*" || goals.split(" ").includes(run.goal.id));
  const active = matches && id === flow.active;
  const expanded = active && !run.collapsed;
  const text = guidanceText(step);
  const message = action || text?.[0];
  const result = expected ?? (!action ? text?.[1] : undefined);

  useLayoutEffect(() => {
    if (!matches || !register) return;
    return register({ id, element: element.current, priority,
      records: { person, visit, event, ...(record ? { [record]: recordId } : {}) },
    });
  }, [matches, register, id, priority, record, recordId, person, visit, event]);

  useLayoutEffect(() => {
    if (active && bindRecord) bind(record, recordId);
  }, [active, bind, bindRecord, record, recordId]);

  function targetElement() {
    const wrapper = targetScope ? document.getElementById(targetScope) : element.current?.parentElement;
    const candidate = target && wrapper?.querySelector(`[data-guide="${target}"]`);
    return candidate?.getClientRects().length && !candidate.matches(":disabled, [aria-disabled=true]") &&
      !candidate.closest("[hidden], [inert]") ? candidate : null;
  }

  useLayoutEffect(() => {
    if (!expanded || !target) return;
    const wrapper = targetScope ? document.getElementById(targetScope) : element.current?.parentElement;
    const node = wrapper?.querySelector(`[data-guide="${target}"]`);
    if (!node?.getClientRects().length || node.matches(":disabled, [aria-disabled=true]") ||
        node.closest("[hidden], [inert]")) return;
    node.classList.add("guidance-target");
    const descriptions = (node.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean);
    node.setAttribute("aria-describedby", [...descriptions, id].join(" "));
    return () => {
      node.classList.remove("guidance-target");
      const descriptions = (node.getAttribute("aria-describedby") || "").split(/\s+/).filter((value) => value && value !== id);
      if (descriptions.length) node.setAttribute("aria-describedby", descriptions.join(" "));
      else node.removeAttribute("aria-describedby");
    };
  });

  function focusControl(id) {
    requestAnimationFrame(() => document.getElementById(id)?.focus({ preventScroll: true }));
  }
  function finish() {
    const node = targetElement();
    const layer = element.current?.closest(layers);
    const nearby = layer && [...layer.querySelectorAll("button:not(:disabled), input:not(:disabled), a[href]")]
      .find((control) => !control.closest(".guidance-slot, [hidden], [inert]") && control.getClientRects().length);
    (node || nearby || document.getElementById("workspace-guide-button"))?.focus({ preventScroll: true });
    flow.finish();
  }
  function focusTarget() {
    const node = targetElement();
    if (node) {
      node.scrollIntoView({ block: "nearest", behavior: "instant" });
      node.focus({ preventScroll: true });
    } else {
      hint.current?.focus({ preventScroll: true });
    }
  }

  return <div ref={element} className="guidance-slot" hidden={!active}>
    {active && (expanded ? (
      <aside id={id + "-hint"} className="guidance-hint" aria-label="Покрокова настанова" tabIndex={-1} ref={hint}>
        <div id={id} role="status">
          <div className="guidance-heading"><strong>{run.goal.title}</strong><span>Крок {number}</span></div>
          <p className="guidance-action">{message}</p>
          {result && <p>{result}</p>}
        </div>
        <div className="guidance-actions">
          {target && <button className="text-btn" type="button" onClick={focusTarget}>Показати на екрані</button>}
          <button id={id + "-details"} className="text-btn" type="button" onClick={(event) => guide?.show(event.currentTarget, detailsTopic || run.goal.topic, capabilities, drawer?.id)}>Докладніше</button>
          <button className="text-btn" type="button" onClick={() => { flow.collapse(true); focusControl(id + "-resume"); }}>Згорнути підказку</button>
          <button className="text-btn" type="button" onClick={finish} title="Робочий запис залишиться відкритим">Завершити настанову</button>
        </div>
      </aside>
    ) : <button id={id + "-resume"} className="btn ghost small guidance-resume" type="button" onClick={() => { flow.collapse(false); focusControl(id + "-hint"); }}>Продовжити настанову</button>)}
  </div>;
}

export function GuidanceFallback({ mode, navigationOpen, inMenu = false, openGroup }) {
  const guidance = useGuidance();
  const goal = guidance?.run?.goal;
  if (!goal) return null;
  if (!guidance.allowed) return (
    <aside className="guidance-hint" aria-label="Покрокова настанова">
      <p>Поточний режим або доступ змінився. Оберіть інше завдання в «Інструкція».</p>
      <button type="button" className="text-btn" title="Робочий запис залишиться відкритим" onClick={() => {
        document.getElementById("workspace-guide-button")?.focus({ preventScroll: true });
        guidance.finish();
      }}>Завершити настанову</button>
    </aside>
  );
  const people = ["people", "person-new", "visit", "plan", "person-report"].includes(goal.id);
  const paths = {
    test: "«Тестування» → «Призначені тестування»",
    paper: "«Тестування» → «Результати тестування»",
    work: "«Робочий стіл»",
    case: mode === "processes" ? "«Напрями роботи» → «Справи ППВ»" : "«Документи» → «Справи ППВ»",
    review: "«Робочий стіл» і відкрийте «Повторне ППВ · на контролі»",
    adapt: mode === "processes" ? "«Напрями роботи» → «Адаптація»" : "«Робочий стіл» і відкрийте «Строки адаптації»",
    task: "«Задачі»", staff: "«Психологи»",
    registry: "«Робочий стіл» і відкрийте чергу переданих довідок",
    transfer: "«Психологи» й відкрийте «Передача планів»",
    report: mode === "processes" ? "«Документи й звіти» → «Звіти»" : "«Документи» → «Звіти»",
    training: mode === "processes" ? "«Напрями роботи» → «Облік ППсП»" : "«Планування» → «Облік ППсП»",
  };
  const path = people ? "«Особовий склад»" : paths[goal.id] || "«Планування»";
  const destinations = {
    test: "/questionnaires", paper: "/testing?tab=results",
    case: "/selection", report: "/reports", training: "/planning/ppsp",
    work: "/", task: "/tasks", staff: "/psychologists", registry: "/", review: "/", transfer: "/psychologists", adapt: mode === "processes" ? "/adaptation" : "/",
  };
  const pathTarget = people ? "/respondents" : destinations[goal.id] || "/planning";
  const groups = {
    test: "Тестування", paper: "Тестування",
    case: mode === "processes" ? "Напрями роботи" : "Документи",
    report: mode === "processes" ? "Документи й звіти" : "Документи",
    training: mode === "processes" ? "Напрями роботи" : "Планування",
    adapt: mode === "processes" ? "Напрями роботи" : null,
  };
  const group = groups[goal.id] || (pathTarget === "/planning" && mode !== "processes" ? "Планування" : null);
  const target = !navigationOpen ? "navigation.toggle" : group && (!inMenu || openGroup !== group) ? group : pathTarget;
  return <GuideSlot goals="*" priority={0} target={target}
    targetScope={!navigationOpen ? "oscar-topbar" : "main-navigation"}
    action={!navigationOpen ? 'Відкрийте меню кнопкою «Розгорнути навігацію».' : `У меню виберіть ${path}.`}
    expected={Object.keys(guidance.run.records).length
      ? "Для іншого запису виберіть нову ціль в інструкції." : undefined}
  />;
}
