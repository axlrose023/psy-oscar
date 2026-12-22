import { useId, useLayoutEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import Icon from "../components/Icon.jsx";
import { FeedbackDashboardInvite } from "../components/ProductFeedback.jsx";
import { useClinicalWorkflow } from "../lib/clinical-workflow.jsx";
import { ProcessWorkspaceContext, useProcessWorkspace } from "../lib/use-process-workspace.js";
import { useUiFeatures } from "../lib/ui-features.js";
import { GuideContext, useGuide } from "./guide-context.js";
import { groupGuideItems, guideDirectionFor, guideTopicFor, searchArticles, visibleArticle } from "./guide-topics.js";
import { GuidanceProvider } from "./Guidance.jsx";
import { useGuidance } from "./guidance-context.js";
import { availableGoals } from "./guidance.js";
import "./guide.css";

function wasIntroduced(key) {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

export function WorkspaceGuide({ user, overlay, initialVerified = false, children }) {
  const { pathname, search, key } = useLocation();
  const { enabled: workspace } = useClinicalWorkflow();
  const { features } = useUiFeatures();
  const processState = useProcessWorkspace(user, { withVerification: true, initialVerified });
  const { navigation, confirmed: processes } = processState;
  const mode = !workspace ? "basic" : processes == null ? "pending" : processes ? "processes" : "workspace";
  const storageKey = `psy_workspace:${user.id}:guide-intro:v1`;
  const [intro, setIntro] = useState(() => ({ seen: wasIntroduced(storageKey), dismissedOn: null }));
  if (intro.dismissedOn && intro.dismissedOn !== pathname) setIntro({ seen: true, dismissedOn: null });
  const [requested, setRequested] = useState(null);
  if (requested && requested.key !== key) setRequested(null);
  const request = requested?.key === key ? requested : null;
  const capabilities = {
    workspace, processes, fallback: processes === false,
    calendar: features.calendar === true, listCalendar: features.calendar !== true,
    admin: user.role === "admin", staff: user.role === "admin" || user.can_manage_staff,
    selectionReview: user.can_review_selection,
    rating: user.can_edit_rating,
    feedback: user.role === "psychologist" && user.product_feedback?.can_send,
    feedbackInbox: user.product_feedback?.can_read,
  };

  function show(trigger, topic = guideTopicFor(pathname, search), localCapabilities, inline = false) {
    const drawerScroll = inline ? trigger.closest(".oscar-ready-drawer")?.scrollTop : null;
    setRequested({ key, trigger, topic, localCapabilities, inline, drawerScroll });
  }

  function dismiss() {
    setRequested(null);
    const trigger = request?.trigger;
    // The trigger may be inside the first-visit message, which is dismissed on open.
    requestAnimationFrame(() => {
      if (document.querySelector(".guide-panel")) return;
      const drawer = request?.inline && trigger?.closest(".oscar-ready-drawer");
      if (drawer && request.drawerScroll != null) drawer.scrollTop = request.drawerScroll;
      (trigger?.isConnected ? trigger : document.getElementById(trigger?.id) || document.getElementById("workspace-guide-button"))?.focus({ preventScroll: true });
    });
  }

  function finishIntro() {
    setIntro({ seen: true, dismissedOn: pathname });
    try {
      localStorage.setItem(storageKey, "1");
    } catch {
      // The active account still remembers the choice until the session ends.
    }
  }

  const context = {
    show, dismiss, request, processes: navigation,
    environment: {
      capabilities: { ...capabilities, ...request?.localCapabilities },
      mode,
      context: { topic: request?.topic, capabilities: request?.localCapabilities },
    },
    introPending: user.role === "psychologist" && !intro.seen,
    deferFeedback: intro.dismissedOn === pathname,
    finishIntro,
  };
  const topic = guideTopicFor(pathname, search);

  return (
    <ProcessWorkspaceContext.Provider value={{ id: user.id, ...processState }}>
      <GuideContext.Provider value={context}>
        <GuidanceProvider overlay={overlay} environment={context.environment} articleOpen={!!request}
          ambient topic={topic} routeKey={`${pathname}:${topic}`}>
          {children}
          {request && !request.inline && (
            <>
              <div className="scrim guide-scrim" />
              <GuidePanel />
            </>
          )}
        </GuidanceProvider>
      </GuideContext.Provider>
    </ProcessWorkspaceContext.Provider>
  );
}

export function GuideTrigger({ topic, capabilities, topbar = false, inline = false }) {
  const guide = useGuide();
  if (!guide) return null;
  return (
    <button
      type="button"
      id={topbar ? "workspace-guide-button" : undefined}
      className={topbar ? "topbar-guide" : "guide-form-trigger"}
      data-guide-topic={topic}
      aria-label="Інструкція"
      aria-haspopup={inline ? undefined : "dialog"}
      aria-expanded={inline ? guide.request?.inline === inline : undefined}
      title="Інструкція"
      onClick={(event) => guide.show(event.currentTarget, topic, capabilities, inline)}
    >
      <Icon name="help" size={18} />
      {topbar && <span>Інструкція</span>}
    </button>
  );
}

export function GuideDashboardInvite() {
  const guide = useGuide();
  if (guide?.deferFeedback) return null;
  if (!guide?.introPending) return <FeedbackDashboardInvite />;
  return (
    <aside className="guide-intro" aria-label="Перші кроки в Oscar">
      <Icon name="help" size={22} />
      <div>
        <h2>Почнімо роботу в Oscar</h2>
        <p>{guide.environment.mode === "processes"
          ? "Маєте заплановану зустріч? Відкрийте її в «Моя робота». Шукаєте людину? Натисніть «Знайти респондента»."
          : "Oscar показує короткі підказки під час роботи. Для покрокової настанови оберіть робочу ціль."}</p>
      </div>
      <div className="guide-intro-actions">
        <button type="button" className="btn ghost" aria-haspopup="dialog" onClick={(event) => {
          guide.show(event.currentTarget, "goals");
          guide.finishIntro();
        }}>Показати, куди натискати</button>
        <button type="button" className="text-btn" onClick={() => {
          guide.finishIntro();
          document.getElementById("workspace-guide-button")?.focus({ preventScroll: true });
        }}>Працювати самостійно</button>
      </div>
    </aside>
  );
}

function IndexItem({ item, description, label = item.title, onOpen }) {
  return <li><button type="button" data-guide-return={item.id} onClick={() => onOpen(item)}>
    <span>{label}{description && <small>{description}</small>}</span>
    <Icon name="chevron" size={16} />
  </button></li>;
}

function DirectionIndex({ items, expanded, setExpanded, onOpen, countLabel }) {
  const listId = useId();
  return <ul className="guide-topic-list">
    {groupGuideItems(items).map(({ id, title, summary, items }) => {
      if (items.length === 1) {
        return <IndexItem key={id} item={items[0]} label={title} description={summary ?? items[0].title} onOpen={onOpen} />;
      }
      const open = expanded.has(id);
      const groupId = listId + id;
      return <li key={id}>
        <button type="button" aria-expanded={open} aria-controls={groupId} onClick={() => {
          setExpanded((current) => {
            const next = new Set(current);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
          });
        }}>
          <span>{title}<small>{countLabel}: {items.length}</small></span>
          <Icon name="chevron" size={16} />
        </button>
        <ul id={groupId} className="guide-topic-list guide-direction-items" hidden={!open}>
          {items.map((item) => <IndexItem key={item.id} item={item} onOpen={onOpen} />)}
        </ul>
      </li>;
    })}
  </ul>;
}

export function GuidePanel({ inline = false }) {
  const { request, dismiss, environment } = useGuide();
  const [id, setId] = useState(() => visibleArticle(request.topic, environment)?.id ??
    (request.topic === "selection-review" ? "selection" : null));
  const [query, setQuery] = useState("");
  const [choosing, setChoosing] = useState(request.topic === "goals");
  const [allGoals, setAllGoals] = useState(false);
  const [selected, setSelected] = useState(null);
  const [expandedTopics, setExpandedTopics] = useState(() => {
    const direction = guideDirectionFor(id);
    return new Set(direction ? [direction.id] : []);
  });
  const [expandedGoals, setExpandedGoals] = useState(() => new Set());
  const flow = useGuidance();
  const options = availableGoals(environment.capabilities, request.topic);
  const relevant = options.filter((goal) => goal.topic === id);
  const heading = useRef(null);
  const search = useRef(null);
  const scroll = useRef(null);
  const topicsOrigin = useRef(null);
  const goalOrigin = useRef(null);
  const returnTo = useRef(null);
  const dialogTitle = useId();
  const article = visibleArticle(id, environment);
  const topic = article?.id;
  const view = selected ? "preview" : choosing ? allGoals ? "allGoals" : "primary"
    : topic ? "article:" + topic : "topics";
  const searching = query.trim().length > 0;
  const results = view === "topics" ? searchArticles(query, environment) : [];

  useLayoutEffect(() => {
    const saved = returnTo.current;
    returnTo.current = null;
    const opener = saved && [...scroll.current.querySelectorAll("[data-guide-return]")]
      .find((button) => button.dataset.guideReturn === saved.id && !button.closest("[hidden]"));
    scroll.current.scrollTop = opener ? saved.top : 0;
    (opener || (saved && search.current) || heading.current)?.focus({ preventScroll: true });
  }, [view]);

  function showTopics() {
    returnTo.current = topicsOrigin.current;
    setChoosing(false);
    setId(null);
  }

  function showGoals() {
    if (view === "topics") topicsOrigin.current = { id: "show-goals", top: scroll.current.scrollTop };
    setChoosing(true);
    setAllGoals(true);
  }

  function openArticle(article) {
    topicsOrigin.current = { id: article.id, top: scroll.current.scrollTop };
    setId(article.id);
  }

  function preview(goal) {
    goalOrigin.current = { id: goal.id, top: scroll.current.scrollTop };
    setSelected(goal);
  }

  return (
    <section
      className={inline ? "guide-panel guide-inline" : "drawer guide-panel"}
      role={inline ? "region" : "dialog"}
      aria-modal={inline ? undefined : true}
      aria-labelledby={dialogTitle}
      onKeyDown={inline ? (event) => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          dismiss();
        }
      } : undefined}
    >
      <header className="guide-panel-head">
        <span id={dialogTitle}>Інструкція</span>
        <button type="button" className="drawer-close" aria-label="Закрити інструкцію" title="Закрити інструкцію" onClick={dismiss}>
          <Icon name="close" size={20} />
        </button>
      </header>
      <div ref={scroll} className="guide-panel-body">
        {choosing || selected ? (
          <div className="guidance-goals">
            {selected ? <>
              <h2 ref={heading} tabIndex={-1}>{selected.title}</h2>
              <p>Ви працюєте у своєму кабінеті. Натискання «Зберегти» змінює робочі дані. Настанову можна згорнути або завершити в будь-який момент.</p>
              <div className="guidance-actions">
                <button type="button" className="btn primary" onClick={() => { flow.start(selected); dismiss(); }}>Почати покроково</button>
                <button type="button" className="text-btn" onClick={() => {
                  returnTo.current = goalOrigin.current;
                  setSelected(null);
                }}>{choosing ? "До робочих завдань" : "До теми"}</button>
              </div>
            </> : <>
              <h2 ref={heading} tabIndex={-1}>{allGoals ? "Покрокові завдання" : "Що хочете зробити?"}</h2>
              {allGoals ? (
                <DirectionIndex items={options} expanded={expandedGoals} setExpanded={setExpandedGoals}
                  onOpen={preview} countLabel="Завдань" />
              ) : (
                <ul className="guide-topic-list">
                  {options.filter((goal) => goal.primary).map((goal) => <IndexItem key={goal.id} item={goal} onOpen={preview} />)}
                </ul>
              )}
              <div className="guidance-actions">
                {!allGoals && <button type="button" className="text-btn" onClick={() => setAllGoals(true)}>Усі завдання</button>}
                <button type="button" className="text-btn" onClick={showTopics}>Усі теми</button>
              </div>
            </>}
          </div>
        ) : article ? (
          <article>
            <button type="button" className="text-btn guide-all" onClick={showTopics}>
              <Icon name="arrow" size={16} /> Усі теми
            </button>
            <h2 ref={heading} tabIndex={-1} data-dialog-initial-focus>{article.title}</h2>
            <div className="guidance-goals">
              {relevant.map((goal) => <button key={goal.id} type="button" data-guide-return={goal.id} className="btn ghost small" onClick={() => preview(goal)}>{goal.title} · Покроково</button>)}
              {topic === "results" && environment.context.capabilities?.assessmentWrite !== false && (
                <button type="button" data-guide-return="test" className="btn ghost small" onClick={() => preview({
                  ...options.find((goal) => goal.id === "test"), title: "Оцінити результат", topic: "results", reviewExisting: true,
                })}>Оцінити результат · Покроково</button>
              )}
              <button type="button" className="text-btn" onClick={showGoals}>Усі завдання</button>
            </div>
            {article.entry && <p className="guide-entry">{article.entry}</p>}
            {article.steps.length > 0 && (
              <ol className="guide-steps">
                {article.steps.map(({ action, expected, recovery, conditional }) => (
                  <li key={action}>
                    <p className="guide-action">
                      {conditional && <span className="guide-condition">Якщо дія доступна. </span>}
                      {action}
                    </p>
                    <p><strong>Що має з’явитися.</strong> {expected}</p>
                    {recovery && <details><summary>Якщо не вдалося</summary><p>{recovery}</p></details>}
                  </li>
                ))}
              </ol>
            )}
            <h3>Як повернутися</h3>
            <p>{article.returnTo}</p>
            {article.related.length > 0 && (
              <>
                <h3>Пов’язані теми</h3>
                <ul className="guide-related">
                  {article.related.map((id) => (
                    <li key={id}><button type="button" className="text-btn" onClick={() => setId(id)}>
                      {visibleArticle(id, environment)?.title}
                    </button></li>
                  ))}
                </ul>
              </>
            )}
          </article>
        ) : (
          <>
            <h2 ref={heading} tabIndex={-1} data-dialog-initial-focus>Усі теми</h2>
            <button type="button" data-guide-return="show-goals" className="text-btn" onClick={showGoals}>Усі завдання</button>
            <div className="guide-search">
              <label>
                <span>Пошук за темами</span>
                <input ref={search} className="input" type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
              </label>
              {query && <button type="button" className="guide-clear" aria-label="Очистити пошук" onClick={() => {
                setQuery("");
                search.current?.focus({ preventScroll: true });
              }}><Icon name="close" size={16} /></button>}
            </div>
            {searching ? <>
              <p role="status">{results.length ? `Знайдено тем: ${results.length}` : "За цим запитом тем немає. Спробуйте інше слово."}</p>
              <ul className="guide-topic-list">
                {results.map((item) => <IndexItem key={item.id} item={item}
                  description={guideDirectionFor(item.id)?.title} onOpen={openArticle} />)}
              </ul>
            </> : <DirectionIndex items={results} expanded={expandedTopics} setExpanded={setExpandedTopics}
              onOpen={openArticle} countLabel="Тем" />}
          </>
        )}
      </div>
    </section>
  );
}
