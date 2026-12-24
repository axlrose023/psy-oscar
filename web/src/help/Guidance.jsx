import { useCallback, useContext, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Icon from "../components/Icon.jsx";
import { GuidanceContext, GuidanceDrawer, useGuidance } from "./guidance-context.js";
import { useGuide } from "./guide-context.js";
import { acceptGuidance, goals as guideGoals, guidanceText, sameRecords } from "./guidance.js";
import "./guidance.css";

const layers = ".drawer:not(.dossier-full-page), .oscar-ready-drawer";
const confirmations = ".confirm-dialog, .confirm-card, .test-modal";
const pageHostId = "oscar-guidance-page";

const ambientMessages = {
  day: "Перевірте заплановану роботу на сьогодні. Відкрийте потрібний запис або знайдіть респондента.",
  people: "Знайдіть людину за прізвищем, логіном або ІПН. Перед відкриттям картки звірте її дані.",
  account: "Перегляньте дані свого облікового запису. Зверніться до адміністратора, якщо потрібні зміни доступу.",
  staff: "Знайдіть працівника, щоб переглянути його картку та доступні повноваження.",
  "feedback-inbox": "Відкрийте відгук, щоб переглянути повідомлення та його стан.",
  visit: "Звірте людину, дату й стан прийому. Доступні наступні дії показані в записі.",
  plan: "Перевірте стан плану допомоги та графік зустрічей.",
  calendar: "Знайдіть захід за датою або напрямом роботи. Відкрийте його, щоб переглянути деталі.",
  selection: "Знайдіть потрібну справу ППВ та перевірте її поточний етап.",
  "selection-review": "Відкрийте справу, щоб звірити попередній висновок і доступні дії.",
  "selection-materials": "Звірте людину, справу та реквізити перед відкриттям документа.",
  adaptation: "Звірте період адаптації й відкрийте потрібний етап.",
  screening: "Відкрийте захід скринінгу та звірте обраного учасника.",
  group: "Відкрийте групове дослідження, щоб переглянути учасників і стан протоколу.",
  training: "Виберіть період і підрозділ, щоб звірити заняття ППсП.",
  "recovery-work": "Виберіть напрям роботи та відкрийте потрібний захід.",
  tasks: "Перевірте строк і стан задачі, перш ніж відкрити її для роботи.",
  reports: "Виберіть період і потрібні напрями, потім перевірте показники звіту.",
  assign: "Знайдіть призначення, щоб продовжити тестування або переглянути результат.",
  catalog: "Знайдіть потрібну методику й перевірте доступний спосіб роботи з нею.",
  results: "Знайдіть результат за людиною або методикою та відкрийте його для перегляду.",
  handoff: "Звірте людину й методику перед передачею екрана.",
  registry: "Звірте реквізити документа та його поточний стан.",
  transfer: "Звірте поточного відповідального та доступні дії перед передачою.",
};

export function GuidanceHost({ obscured = false }) {
  const { setPageHost, covered: overlayCovered, routeKey } = useGuidance() || {};
  const covered = overlayCovered || obscured;
  const region = useRef(null);
  const height = useRef(0);
  const ref = useCallback((element) => {
    region.current = element;
    setPageHost?.(element);
  }, [setPageHost]);

  useLayoutEffect(() => {
    const node = region.current;
    height.current = 0;
    delete node.dataset.reserved;
    node.style.removeProperty("--guidance-reserved-height");
    function measure() {
      if (!node.firstElementChild) return;
      const current = node.getBoundingClientRect().height;
      if (current > 0) height.current = current;
    }
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(node);
    measure();
    return () => observer?.disconnect();
  }, [routeKey]);

  useLayoutEffect(() => {
    const node = region.current;
    if (covered && height.current > 0) {
      node.style.setProperty("--guidance-reserved-height", `${height.current}px`);
      node.dataset.reserved = "";
    }
    if (covered || !Object.hasOwn(node.dataset, "reserved")) return;
    // On close, keep the space until the page slot has had a chance to register again.
    const frame = requestAnimationFrame(() => {
      delete node.dataset.reserved;
      node.style.removeProperty("--guidance-reserved-height");
    });
    return () => cancelAnimationFrame(frame);
  }, [covered, routeKey]);

  return <div ref={ref} id={pageHostId} className="guidance-region guidance-region-page" />;
}

function visibleSlot(element) {
  if (!element.isConnected || element.parentElement?.closest("[hidden], [inert]")) return false;
  const details = element.closest("details:not([open])");
  if (details && !details.querySelector(":scope > summary")?.contains(element)) return false;
  let parent = element.parentElement;
  while (parent && getComputedStyle(parent).display === "contents") parent = parent.parentElement;
  return !!parent?.getClientRects().length;
}

export function GuidanceProvider({ children, overlay, environment, articleOpen, ambient = false, topic, routeKey }) {
  const [run, setRun] = useState(null);
  const [points, setPoints] = useState([]);
  const [ambientCollapse, setAmbientCollapse] = useState(null);
  const [drawerRegion, setDrawerRegion] = useState(null);
  const [pageRegion, setPageHost] = useState(null);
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
  const automatic = ambient && !run && !blocked && !articleOpen;
  const ambientCollapsed = ambientCollapse?.key === routeKey && ambientCollapse?.layer === top;
  const localTopic = top?.querySelector("[data-guide-topic]")?.dataset.guideTopic;
  const activeTopic = top ? localTopic : topic;
  useLayoutEffect(() => {
    if (!top || blocked || articleOpen) return;
    const body = top.querySelector(".oscar-ready-drawer-body, .drawer-body") || top;
    const region = document.createElement("div");
    region.className = "guidance-region guidance-region-drawer";
    body.prepend(region);
    queueMicrotask(() => { if (region.isConnected) setDrawerRegion({ layer: top, region }); });
    return () => region.remove();
  }, [top, blocked, articleOpen]);
  const host = top ? drawerRegion?.layer === top && drawerRegion.region.isConnected ? drawerRegion.region : null
    : pageRegion?.isConnected ? pageRegion : null;
  const winner = (allowed || automatic) && !blocked && !articleOpen
    ? points.reduce((selected, point) => {
      if (!visibleSlot(point.element) ||
          (top && !top.contains(point.element)) ||
          (!top && point.element.closest(layers))) return selected;
      if (run) {
        if (!(point.goals === "*" || point.goals.split(" ").includes(run.goal.id)) ||
            !sameRecords(run.records, point.records)) return selected;
        return !selected || point.priority >= selected.priority ? point : selected;
      }
      if (!point.ambient) return selected;
      const candidates = guideGoals.filter((goal) => point.goals.split(" ").includes(goal.id) &&
        (!goal.requires || environment.capabilities[goal.requires] === true));
      if (!candidates.length) return selected;
      const relevant = point.topic === activeTopic || candidates.some((goal) => goal.topic === activeTopic);
      const rank = point.priority + (relevant ? 1000 : 0);
      return !selected || rank > selected.rank ? { ...point, rank } : selected;
    }, null) : null;

  const value = {
    run, allowed, automatic, register, track, bind, active: winner?.id, host, topic: activeTopic, ambientCollapsed, setPageHost,
    covered: !!top || articleOpen, routeKey,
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
    collapse(collapsed) {
      if (run) setRun((current) => current && { ...current, collapsed });
      else setAmbientCollapse(collapsed ? { key: routeKey, layer: top } : null);
    },
    finish() { setRun(null); },
  };

  return <GuidanceContext.Provider value={value}>{children}
    {automatic && !winner && host && createPortal(<AmbientFallback topic={activeTopic} layer={top} />, host)}
  </GuidanceContext.Provider>;
}

export function GuideSlot({
  goals, step, number = 1, action, expected, target, targetScope, priority = 10, enabled = true,
  record, recordId, person, visit, event, bindRecord = false, detailsTopic,
  capabilities, ambient = false, inline = false,
}) {
  const id = useId();
  const element = useRef(null);
  const hint = useRef(null);
  const focusButton = useRef(null);
  const shownTarget = useRef(null);
  const [highlighted, setHighlighted] = useState(null);
  const flow = useGuidance();
  const guide = useGuide();
  const drawer = useContext(GuidanceDrawer);
  const { register, bind } = flow || {};
  const run = flow?.run;
  const text = guidanceText(step);
  const message = action || text?.[0];
  const hasMessage = !!message;
  const manual = !!run;
  const result = expected ?? (!action ? text?.[1] : undefined);
  const matches = flow?.allowed && enabled && !drawer?.hidden && (goals === "*" || goals.split(" ").includes(run.goal.id));
  const passive = flow?.automatic && ambient && enabled && !drawer?.hidden;
  const active = (matches || passive) && id === flow.active;
  const expanded = active && !(run ? run.collapsed : flow.ambientCollapsed);
  const passiveTopic = detailsTopic || guideGoals.find((goal) => goals.split(" ").includes(goal.id) && goal.topic === flow?.topic)?.topic ||
    guideGoals.find((goal) => goals.split(" ").includes(goal.id))?.topic || flow?.topic;
  const host = inline ? null : flow?.host;

  useLayoutEffect(() => {
    if ((!matches && !passive) || !register || !hasMessage) return;
    return register({ id, element: element.current, priority, goals, ambient, topic: detailsTopic,
      records: { person, visit, event, ...(record ? { [record]: recordId } : {}) },
    });
  }, [matches, passive, register, id, priority, goals, ambient, detailsTopic, hasMessage, record, recordId, person, visit, event]);

  useLayoutEffect(() => {
    if (active && manual && bindRecord) bind(record, recordId);
  }, [active, manual, bind, bindRecord, record, recordId]);

  function targetElement() {
    const wrapper = targetScope ? document.getElementById(targetScope) : element.current?.parentElement;
    const candidate = target && wrapper?.querySelector(`[data-guide="${target}"]`);
    return candidate && visibleSlot(candidate) && candidate.getClientRects().length &&
      getComputedStyle(candidate).visibility === "visible" &&
      !candidate.closest(":disabled, [aria-disabled=true]") ? candidate : null;
  }

  useLayoutEffect(() => {
    const node = expanded ? targetElement() : null;
    if (node) shownTarget.current = node;
    if (focusButton.current) {
      focusButton.current.hidden = !node;
      // A target disabled for a moment keeps the place of the hidden button, so its neighbours stay.
      const known = shownTarget.current;
      const waiting = !node && known?.isConnected && known.dataset.guide === target &&
        known.closest(":disabled, [aria-disabled=true]");
      focusButton.current.classList.toggle("holds-place", !!waiting);
    }
    if (!node) return;
    if (!run && highlighted !== node) return;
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
      if (!run) setHighlighted(node);
      node.scrollIntoView({ block: "nearest", behavior: "instant" });
      node.focus({ preventScroll: true });
    } else {
      hint.current?.focus({ preventScroll: true });
    }
  }

  const panel = active && (expanded ? (
      <aside id={id + "-hint"} className="guidance-hint" aria-label={run ? "Покрокова настанова" : "Підказка"} tabIndex={-1} ref={hint}>
        <Icon name="book" size={18} />
        <div id={id} className="guidance-copy" role={run ? "status" : undefined}>
          {run && <div className="guidance-heading"><strong>{run.goal.title}</strong>{number !== null && <span>Крок {number}</span>}</div>}
          <p className="guidance-action">
            {!run && <span className="guidance-label" aria-hidden="true">Підказка&nbsp;· </span>}{message}
          </p>
          {result && <p className="guidance-result">{result}</p>}
        </div>
        <div className="guidance-actions">
          {target && <button ref={focusButton} hidden className="guidance-button guidance-focus-button" type="button" onClick={focusTarget}>Показати на екрані</button>}
          <button id={id + "-details"} data-guide-details={detailsTopic || ""} className="guidance-button" type="button" onClick={(event) => guide?.show(event.currentTarget, run ? detailsTopic || run.goal.topic : passiveTopic, capabilities, drawer?.id)}>Докладніше</button>
          <button className="guidance-icon-button" type="button" aria-label="Згорнути підказку" title="Згорнути підказку" aria-expanded="true" onClick={() => { flow.collapse(true); focusControl(id + "-resume"); }}><Icon name="chevron" size={16} /></button>
          {run && <button className="guidance-icon-button" type="button" aria-label="Завершити настанову" onClick={finish} title="Завершити настанову · робочий запис залишиться відкритим"><Icon name="close" size={16} /></button>}
        </div>
      </aside>
    ) : <button id={id + "-resume"} className="guidance-resume" type="button" aria-expanded="false" onClick={() => { flow.collapse(false); focusControl(id + "-hint"); }}><Icon name="book" size={16} />{run ? "Продовжити настанову" : "Підказка"}</button>);
  return <>
    <div ref={element} className="guidance-slot" hidden={!active || !!host}>{!host && panel}</div>
    {host && panel && createPortal(panel, host)}
  </>;
}

function AmbientFallback({ topic, layer }) {
  const flow = useGuidance();
  const guide = useGuide();
  const id = useId();
  const trigger = layer?.querySelector("[data-guide-topic]");
  const message = ambientMessages[topic] || "Звірте дані поточного запису. Якщо потрібне пояснення, відкрийте інструкцію.";
  function details(event) {
    if (trigger && visibleSlot(trigger)) guide?.showFormFromHint(event.currentTarget, trigger);
    else guide?.show(event.currentTarget, topic);
  }
  function collapse(value, focus) {
    flow.collapse(value);
    requestAnimationFrame(() => document.getElementById(id + focus)?.focus({ preventScroll: true }));
  }
  return flow.ambientCollapsed ? <button id={id + "-resume"} className="guidance-resume" type="button" aria-expanded="false" onClick={() => collapse(false, "-hint")}><Icon name="book" size={16} />Підказка</button> : (
    <aside id={id + "-hint"} className="guidance-hint" aria-label="Підказка" tabIndex={-1}>
      <Icon name="book" size={18} />
      <div className="guidance-copy">
        <p className="guidance-action"><span className="guidance-label" aria-hidden="true">Підказка&nbsp;· </span>{message}</p>
      </div>
      <div className="guidance-actions">
        <button data-guide-details="" className="guidance-button" type="button" onClick={details}>Докладніше</button>
        <button className="guidance-icon-button" type="button" aria-label="Згорнути підказку" title="Згорнути підказку" aria-expanded="true" onClick={() => collapse(true, "-resume")}><Icon name="chevron" size={16} /></button>
      </div>
    </aside>
  );
}

export function GuidanceFallback({ mode, navigationOpen, inMenu = false, openGroup }) {
  const guidance = useGuidance();
  const goal = guidance?.run?.goal;
  if (!goal) return null;
  if (!guidance.allowed) {
    const panel = <aside className="guidance-hint" aria-label="Покрокова настанова">
      <Icon name="book" size={18} />
      <div className="guidance-copy"><p className="guidance-action">Поточний режим або доступ змінився. Оберіть інше завдання в «Інструкція».</p></div>
      <button type="button" className="guidance-button" title="Робочий запис залишиться відкритим" onClick={() => {
        document.getElementById("workspace-guide-button")?.focus({ preventScroll: true });
        guidance.finish();
      }}>Завершити настанову</button>
    </aside>;
    return guidance.host && !inMenu ? createPortal(panel, guidance.host) : panel;
  }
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
  return <GuideSlot goals="*" priority={0} target={target} inline={inMenu}
    targetScope={!navigationOpen ? "oscar-topbar" : "main-navigation"}
    action={!navigationOpen ? 'Відкрийте меню кнопкою «Розгорнути навігацію».' : `У меню виберіть ${path}.`}
    expected={Object.keys(guidance.run.records).length
      ? "Для іншого запису виберіть нову ціль в інструкції." : undefined}
  />;
}
