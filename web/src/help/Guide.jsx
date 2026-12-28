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
import { hasProcessEntry, overviewForTopic, processContextFor, processOverviews } from "./process-overviews.js";
import AccountRights from "./AccountRights.jsx";
import "./guide.css";

function wasIntroduced(key) {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

export function WorkspaceGuide({ user, overlay, onProfile, initialVerified = false, children }) {
  const location = useLocation();
  const { pathname, search, key } = location;
  const { enabled: workspace } = useClinicalWorkflow();
  const { features } = useUiFeatures();
  const processState = useProcessWorkspace(user, { withVerification: true, initialVerified, onProfile });
  const { navigation, confirmed: processes } = processState;
  const mode = !workspace ? "basic" : processes == null ? "pending" : processes ? "processes" : "workspace";
  const storageKey = `psy_workspace:${user.id}:guide-intro:v1`;
  const [intro, setIntro] = useState(() => ({ seen: wasIntroduced(storageKey), dismissedOn: null }));
  if (intro.dismissedOn && intro.dismissedOn !== pathname) setIntro({ seen: true, dismissedOn: null });
  const [requested, setRequested] = useState(null);
  const hintOpener = useRef(null);
  if (requested && requested.key !== key) setRequested(null);
  const request = requested?.key === key ? requested : null;
  const capabilities = {
    workspace, processes, fallback: processes === false,
    calendar: features.calendar === true, listCalendar: features.calendar !== true,
    admin: user.role === "admin", staff: user.role === "admin" || user.can_manage_staff,
    selectionReview: user.can_review_selection,
    staffAuthority: user.can_manage_staff, calendarRegistrar: user.calendar_registrar,
    rating: user.can_edit_rating,
    feedback: user.role === "psychologist" && user.product_feedback?.can_send,
    feedbackInbox: user.product_feedback?.can_read,
  };

  function show(trigger, topic = guideTopicFor(pathname, search), localCapabilities, inline = false) {
    const layer = trigger.closest(".drawer, .oscar-ready-drawer");
    const drawerScroll = inline ? trigger.closest(".oscar-ready-drawer")?.scrollTop : null;
    const opener = hintOpener.current || trigger;
    setRequested({
      key, trigger, opener, topic, localCapabilities, inline, drawerScroll, layer,
      process: processContextFor(location, topic, localCapabilities, layer, opener.dataset.guideDetails),
    });
  }

  function showFormFromHint(opener, trigger) {
    hintOpener.current = opener;
    try {
      trigger.click();
    } finally {
      hintOpener.current = null;
    }
  }

  function dismiss() {
    setRequested(null);
    const { trigger, opener, layer } = request || {};
    // The trigger may be inside the first-visit message, which is dismissed on open.
    requestAnimationFrame(() => {
      if (document.querySelector(".guide-panel")) return;
      const drawer = request?.inline && trigger?.closest(".oscar-ready-drawer");
      if (drawer && request.drawerScroll != null) drawer.scrollTop = request.drawerScroll;
      const restored = opener?.isConnected ? opener : opener?.id && document.getElementById(opener.id);
      const hintHost = layer || document.getElementById("oscar-guidance-page");
      const hint = opener?.hasAttribute("data-guide-details") && hintHost?.querySelector("[data-guide-details]");
      (restored || hint || (trigger?.isConnected && trigger) || document.getElementById("workspace-guide-button"))
        ?.focus({ preventScroll: true });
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
    show, showFormFromHint, dismiss, request, processes: navigation,
    environment: {
      capabilities: { ...capabilities, ...request?.localCapabilities },
      mode,
      context: { topic: request?.topic, capabilities: request?.localCapabilities },
    },
    introPending: ["admin", "psychologist"].includes(user.role) && !intro.seen,
    deferFeedback: intro.dismissedOn === pathname,
    finishIntro,
  };
  const topic = guideTopicFor(pathname, search);
  // A filter can change the suggested article while the same page stays open.
  // Keep collapse state with the page, independently of the help topic.

  return (
    <ProcessWorkspaceContext.Provider value={{ id: user.id, ...processState }}>
      <GuideContext.Provider value={context}>
        <GuidanceProvider overlay={overlay} environment={context.environment} articleOpen={!!request}
          ambient topic={topic} routeKey={pathname}>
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
  const admin = guide.environment.capabilities.admin;
  return (
    <aside className="guide-intro" aria-label="Перші кроки в Oscar">
      <Icon name="help" size={22} />
      <div>
        <h2>Почнімо роботу в Oscar</h2>
        <p>{admin ? "Ви увійшли як адміністратор. Перегляньте свої права, щоб дізнатися, з чого почати."
          : guide.environment.mode === "processes"
          ? "Маєте заплановану зустріч? Відкрийте її в «Моя робота». Шукаєте людину? Натисніть «Знайти респондента»."
          : "Oscar показує короткі підказки під час роботи. Для покрокової настанови оберіть робочу ціль."}</p>
      </div>
      <div className="guide-intro-actions">
        {admin && <button type="button" className="btn ghost" aria-haspopup="dialog" onClick={(event) => {
          guide.show(event.currentTarget, "rights");
          guide.finishIntro();
        }}>Мої права</button>}
        {!admin && <button type="button" className="btn ghost" aria-haspopup="dialog" onClick={(event) => {
          guide.show(event.currentTarget, "goals");
          guide.finishIntro();
        }}>Показати, куди натискати</button>}
        {!admin && <button type="button" className="text-btn" aria-haspopup="dialog" onClick={(event) => {
          guide.show(event.currentTarget, "process-catalog");
          guide.finishIntro();
        }}>Оглянути процеси роботи</button>}
        {!admin && <button type="button" className="text-btn" aria-haspopup="dialog" onClick={(event) => {
          guide.show(event.currentTarget, "rights");
          guide.finishIntro();
        }}>Мої права</button>}
        <button type="button" className="text-btn" onClick={() => {
          guide.finishIntro();
          document.getElementById("workspace-guide-button")?.focus({ preventScroll: true });
        }}>Працювати самостійно</button>
      </div>
    </aside>
  );
}

function IndexItem({ item, description, label = item.title, onOpen, returnId = item.id }) {
  return <li><button type="button" data-guide-return={returnId} onClick={(event) => onOpen(item, event.currentTarget)}>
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

function ProcessOverview({ overview, articles, goals, heading, openArticle, preview }) {
  return <article>
    <h2 ref={heading} tabIndex={-1}>{overview.title}</h2>
    <h3>З чого почати</h3>
    <p>{overview.start}</p>
    <h3>Як проходить робота</h3>
    <ol className="guide-steps">
      {overview.steps.map(([title, detail]) => <li key={title}><strong>{title}</strong> {detail}</li>)}
    </ol>
    <h3>Коли робота завершена</h3>
    <p>{overview.done}</p>
    <h3>Докладні інструкції</h3>
    <ul className="guide-related">
      {articles.map((item) => <li key={item.id}>
        <button type="button" className="text-btn" data-guide-return={`article:${item.id}`} onClick={(event) => openArticle(item, event.currentTarget)}>
          {item.title}
        </button>
      </li>)}
      {goals.map((goal) => <li key={goal.id}>
        <button type="button" className="text-btn" data-guide-return={goal.id} onClick={() => preview(goal)}>
          {goal.title} · Покроково
        </button>
      </li>)}
    </ul>
  </article>;
}

export function GuidePanel({ inline = false }) {
  const { request, dismiss, environment } = useGuide();
  const [id, setId] = useState(() => visibleArticle(request.topic, environment)?.id ??
    (request.topic === "selection-review" ? "selection" : null));
  const [query, setQuery] = useState("");
  const [rightsOpen, setRightsOpen] = useState(request.topic === "rights");
  const rightsOrigin = useRef(null);
  const [choosing, setChoosing] = useState(request.topic === "goals");
  const [allGoals, setAllGoals] = useState(false);
  const [selected, setSelected] = useState(null);
  const [processTrail, setProcessTrail] = useState(() => request.topic === "process-catalog" ? [{ kind: "catalog" }] : []);
  const [expandedTopics, setExpandedTopics] = useState(() => {
    const direction = guideDirectionFor(id);
    return new Set(direction ? [direction.id] : []);
  });
  const [expandedGoals, setExpandedGoals] = useState(() => new Set());
  const flow = useGuidance();
  const options = availableGoals(environment.capabilities, request.topic);
  const heading = useRef(null);
  const search = useRef(null);
  const scroll = useRef(null);
  const topicsOrigin = useRef(null);
  const goalOrigin = useRef(null);
  const returnTo = useRef(null);
  const dialogTitle = useId();
  const processPage = processTrail.at(-1);
  const article = visibleArticle(processPage?.kind === "article" ? processPage.id : id, environment);
  const topic = article?.id;
  const relevant = options.filter((goal) => goal.topic === topic);
  const catalog = processOverviews(environment);
  const overview = processPage?.kind === "overview" && catalog.find(({ id }) => id === processPage.id);
  const originTopic = request.topic === "selection-review" && !environment.capabilities.selectionReview ? "selection" : request.topic;
  const processContext = topic === originTopic ? request.process : overviewForTopic(topic);
  const articleOverview = catalog.find(({ id }) => id === processContext);
  const showProcessPage = processPage && (processPage.kind !== "article" || !article);
  const view = rightsOpen ? "rights" : selected ? "preview" : choosing ? allGoals ? "allGoals" : "primary"
    : showProcessPage ? `process:${overview?.id ?? "catalog"}`
    : topic ? "article:" + topic : "topics";
  const searching = query.trim().length > 0;
  const results = view === "topics" ? searchArticles(query, environment) : [];
  const processResults = view === "topics" && searching ? processOverviews(environment, query) : [];
  const resultCount = results.length + processResults.length;
  const orderedCatalog = [...catalog.filter(({ id }) => id === request.process), ...catalog.filter(({ id }) => id !== request.process)];

  useLayoutEffect(() => {
    const saved = returnTo.current;
    returnTo.current = null;
    const body = scroll.current;
    const opener = saved?.id && [...body.querySelectorAll("[data-guide-return]")]
      .find((button) => button.dataset.guideReturn === saved.id && !button.closest("[hidden]"));
    const trigger = saved?.trigger?.isConnected ? saved.trigger : null;
    if (saved?.details) {
      body.querySelectorAll("details").forEach((detail, index) => { detail.open = saved.details[index]; });
    }
    body.scrollTop = saved?.top ?? 0;
    (trigger || opener || (saved && search.current) || heading.current)?.focus({ preventScroll: true });
  }, [view]);

  function showTopics() {
    returnTo.current = topicsOrigin.current;
    setChoosing(false);
    setProcessTrail([]);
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

  function openProcessPage(kind, trigger, id) {
    const body = scroll.current;
    const origin = { id: trigger.dataset.guideReturn, top: body.scrollTop };
    if (view.startsWith("article:")) origin.details = [...body.querySelectorAll("details")].map(({ open }) => open);
    setProcessTrail((trail) => [...trail, { kind, id, origin, from: view }]);
  }

  function backFromProcess() {
    returnTo.current = processPage.origin;
    setProcessTrail((trail) => trail.slice(0, -1));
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
        <button type="button" className="text-btn guide-rights-link" hidden={rightsOpen} onClick={(event) => {
          rightsOrigin.current = { trigger: event.currentTarget, top: scroll.current.scrollTop };
          setRightsOpen(true);
        }}>
          <Icon name="lock" size={17} /> Мої права
        </button>
        <button type="button" className="drawer-close" aria-label="Закрити інструкцію" title="Закрити інструкцію" onClick={dismiss}>
          <Icon name="close" size={20} />
        </button>
      </header>
      <div ref={scroll} className="guide-panel-body">
        {rightsOpen ? <AccountRights heading={heading} capabilities={environment.capabilities} onBack={() => {
          returnTo.current = rightsOrigin.current;
          setRightsOpen(false);
        }} /> : choosing || selected ? (
          <div className="guidance-goals">
            {selected ? <>
              <h2 ref={heading} tabIndex={-1}>{selected.title}</h2>
              <p>Ви працюєте у своєму кабінеті. Натискання «Зберегти» змінює робочі дані. Настанову можна згорнути або завершити в будь-який момент.</p>
              <div className="guidance-actions">
                <button type="button" className="btn primary" onClick={() => { flow.start(selected); dismiss(); }}>Почати покроково</button>
                <button type="button" className="text-btn" onClick={() => {
                  returnTo.current = goalOrigin.current;
                  setSelected(null);
                }}>{choosing ? "До робочих завдань" : showProcessPage ? "До огляду процесу" : "До теми"}</button>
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
        ) : showProcessPage ? (
          <>
            {processPage.from ? <button type="button" className="text-btn guide-all" onClick={backFromProcess}>
              <Icon name="arrow" size={16} /> {processPage.from === "process:catalog" ? "До всіх процесів"
                : processPage.from.startsWith("article:") ? "До теми"
                  : processPage.from.startsWith("process:") ? "До огляду процесу" : "До всіх тем"}
            </button> : <button type="button" className="text-btn guide-all" onClick={showTopics}>
              <Icon name="arrow" size={16} /> Усі теми
            </button>}
            {overview ? (
              <>
                <ProcessOverview overview={overview} heading={heading} preview={preview}
                  articles={overview.topics.map((id) => visibleArticle(id, environment)).filter(Boolean)}
                  goals={options.filter((goal) => overview.goals.includes(goal.id))}
                  openArticle={(item, trigger) => openProcessPage("article", trigger, item.id)} />
                {processPage.from !== "process:catalog" && <button type="button" className="text-btn" data-guide-return="process-catalog"
                  onClick={(event) => openProcessPage("catalog", event.currentTarget)}>До всіх процесів</button>}
              </>
            ) : (
              <>
                <h2 ref={heading} tabIndex={-1}>Процеси роботи</h2>
                <p>Якщо знаєте людину, почніть із її КПС. Заплановану зустріч відкрийте за датою й часом. Для роботи з підрозділом відкрийте захід у плануванні.</p>
                <ul className="guide-topic-list">
                  {orderedCatalog.map((item) => <IndexItem key={item.id} item={item} description={item.summary} returnId={`process:${item.id}`}
                    onOpen={(item, trigger) => openProcessPage("overview", trigger, item.id)} />)}
                </ul>
              </>
            )}
          </>
        ) : article ? (
          <article>
            <div className="guide-index-actions">
              {processPage && <button type="button" className="text-btn guide-all" onClick={backFromProcess}>
                <Icon name="arrow" size={16} /> До огляду процесу
              </button>}
              <button type="button" className="text-btn guide-all" onClick={showTopics}>
                <Icon name="arrow" size={16} /> Усі теми
              </button>
            </div>
            <h2 ref={heading} tabIndex={-1} data-dialog-initial-focus>{article.title}</h2>
            {!processPage && hasProcessEntry(topic) &&
              <button type="button" className="text-btn" data-guide-return="process-entry"
                onClick={(event) => openProcessPage(articleOverview ? "overview" : "catalog", event.currentTarget, articleOverview?.id)}>
                Як проходить процес
              </button>}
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
                    <li key={id}><button type="button" className="text-btn" onClick={() => {
                      if (processPage) setProcessTrail((trail) => [...trail.slice(0, -1), { ...processPage, id }]);
                      else setId(id);
                    }}>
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
            <div className="guide-index-actions">
              <button type="button" data-guide-return="show-goals" className="text-btn" onClick={showGoals}>Усі завдання</button>
              <button type="button" data-guide-return="show-processes" className="text-btn"
                onClick={(event) => openProcessPage("catalog", event.currentTarget)}>Процеси роботи</button>
            </div>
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
              <p role="status">{resultCount ? `Знайдено результатів: ${resultCount}` : "За цим запитом тем немає. Спробуйте інше слово."}</p>
              <ul className="guide-topic-list">
                {results.map((item) => <IndexItem key={item.id} item={item}
                  description={guideDirectionFor(item.id)?.title} onOpen={openArticle} />)}
                {processResults.map((item) => <IndexItem key={`process:${item.id}`} item={item} returnId={`process:${item.id}`}
                  description={`Огляд процесу · ${item.summary}`} onOpen={(item, trigger) => openProcessPage("overview", trigger, item.id)} />)}
              </ul>
            </> : <DirectionIndex items={results} expanded={expandedTopics} setExpanded={setExpandedTopics}
              onOpen={openArticle} countLabel="Тем" />}
          </>
        )}
      </div>
    </section>
  );
}
