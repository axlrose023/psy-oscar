import { workspaceNavigation } from "../lib/workspace-navigation.js";
import { articles } from "./articles.js";

const topicsById = new Map(articles.map((article) => [article.id, article]));

export const guideDirections = [
  { id: "planning", title: "Початок роботи й планування", topics: ["first", "day", "calendar", "tasks"] },
  { id: "care", title: "Супровід · КПС і прийом", topics: ["people", "visit", "plan", "transfer"] },
  { id: "testing", title: "Тестування й методики", topics: ["assign", "handoff", "results", "catalog"] },
  { id: "selection", title: "ППВ · Справи й матеріали", topics: ["selection", "selection-materials", "selection-review"] },
  { id: "adaptation", title: "Адаптація", topics: ["adaptation"] },
  { id: "training", title: "ППсП", topics: ["training"] },
  { id: "screening", title: "Скринінг і СПД", topics: ["screening", "group"] },
  { id: "recovery", title: "Відновлення й додаткова робота", summary: "Індивідуальні й групові заходи", topics: ["recovery-work"] },
  { id: "documents", title: "Звіти й документи", topics: ["reports", "registry"] },
  { id: "account", title: "Кабінет і допомога", topics: ["account", "appearance", "recovery-help", "feedback-send", "feedback-inbox", "staff"] },
];

const directionByTopic = new Map(guideDirections.flatMap((direction) =>
  direction.topics.map((topic) => [topic, direction])));

export function guideDirectionFor(topic) {
  return directionByTopic.get(topic);
}

export function groupGuideItems(items) {
  return guideDirections.flatMap((direction) => {
    const members = direction.topics.flatMap((topic) =>
      items.filter((item) => (item.topic ?? item.id) === topic));
    return members.length ? [{ ...direction, items: members }] : [];
  });
}

export const dossierTopics = {
  care: "visit", adaptation: "adaptation", attempts: "assign", dynamics: "results",
  results: "results", interviews: "selection-materials", certificates: "selection-materials",
  protocols: "selection-materials", access: "people",
};
const testingTopics = {
  results: "results", methodics: "catalog", interviews: "selection-materials",
  certificates: "selection-materials", protocols: "selection-materials",
};

const planningTopics = {
  screening: "screening", spd: "group", recovery: "recovery-work", other: "recovery-work",
};

export function guideTopicFor(pathname, search = "") {
  pathname = pathname.replace(/\/$/, "") || "/";
  const params = new URLSearchParams(search);
  const tab = params.get("tab");
  if (pathname === "/" || pathname === "/workspace/caseload") return "day";
  if (pathname === "/profile") return "account";
  if (pathname === "/tasks") return "tasks";
  if (pathname === "/psychologists") return "staff";
  if (pathname === "/product-feedback/inbox") return "feedback-inbox";
  if (/^\/respondents\/[^/]+\/report(?:\/summary)?\/?$/.test(pathname)) return "reports";
  if (/^\/respondents(?:\/[^/]+)?\/?$/.test(pathname)) {
    const section = pathname === "/respondents" && params.has("dossier")
      ? params.get("dossierSection")
      : params.get("section");
    return Object.hasOwn(dossierTopics, section) ? dossierTopics[section] : "people";
  }
  if (/^\/care\/visits\/[^/]+\/basis\/?$/.test(pathname)) return "transfer";
  if (/^\/care\/visits\/[^/]+\/?$/.test(pathname)) return params.has("registration") ? "registry" : "visit";
  if (/^\/care\/plans\/[^/]+\/?$/.test(pathname)) return "plan";
  if (/^\/responsibility\/(plans|periods)\/[^/]+$/.test(pathname)) return "transfer";
  if (/^\/adaptation(?:\/periods\/[^/]+)?\/?$/.test(pathname)) return "adaptation";
  if (pathname === "/selection" && ["mine", "decision"].includes(params.get("review"))) return "selection-review";
  if (/^\/selection(?:\/[^/]+)?$/.test(pathname)) return "selection";
  if (pathname === "/planning/ppsp") return "training";
  if (pathname === "/planning") {
    const activity = params.get("activity");
    return Object.hasOwn(planningTopics, activity) ? planningTopics[activity] : "calendar";
  }
  if (pathname === "/reports") return "reports";
  if (pathname === "/testing") return Object.hasOwn(testingTopics, tab) ? testingTopics[tab] : "results";
  if (pathname === "/questionnaires") return tab === "catalog" ? "catalog" : "assign";
  if (/^\/questionnaires\/[^/]+\/?$/.test(pathname)) return "results";
  if (/^\/assessments\/[^/]+\/?$/.test(pathname)) return "assign";
  return null;
}

const navigationPaths = {
  calendar: "/planning", selection: "/selection", reports: "/reports", training: "/planning/ppsp",
};

function navigationEntry(id, mode, capabilities) {
  const path = navigationPaths[id];
  if (!path || mode === "pending") return undefined;
  const items = workspaceNavigation(capabilities);
  for (const item of items) {
    if (item.to === path || item.children?.some(({ to }) => to === path)) {
      const child = item.children?.find(({ to }) => to === path);
      return `Відкрийте «${item.label}»${child ? ` → «${child.label}»` : ""}.`;
    }
  }
}

function allowed(requirement, capabilities) {
  return !requirement || capabilities[requirement] === true;
}

const conditionalActions = new Set([
  "createPerson", "startVisit", "visitWrite", "visitAssign", "visitComplete", "visitCorrect", "visitPlan", "nextVisit",
  "eventCreate", "eventMove", "eventComplete", "eventCorrect", "screeningAssign",
  "testAssign", "bundleAssign", "assessmentWrite", "manualWrite", "manualCatalog",
  "selectionCreate", "selectionWrite", "materialWrite", "adaptationCreate", "adaptationStage", "adaptationWrite",
  "groupWrite", "climateIssue", "climateClose", "trainingPlan", "trainingWrite", "taskCreate", "taskWork", "taskLinks",
  "testingReport", "summaryReport",
]);

export function visibleArticle(id, { capabilities, mode, context }) {
  const article = topicsById.get(id);
  if (!article || !allowed(article.requires, capabilities)) return null;
  const scoped = id === context?.topic && context.capabilities;
  const steps = article.steps.flatMap((step) => {
    const { when } = step;
    if (allowed(when, capabilities)) return [step];
    if (scoped || !conditionalActions.has(when)) return [];
    if (!capabilities.workspace && ["bundleAssign", "testingReport", "summaryReport"].includes(when)) return [];
    return [{ ...step, conditional: true }];
  });
  const formSteps = scoped ? steps.filter(({ when }) => when && scoped[when] === true) : [];
  return {
    ...article,
    entry: formSteps.length ? undefined : navigationEntry(id, mode, capabilities) ?? article.entryByMode[mode] ?? article.entryByMode.all,
    steps: formSteps.length ? [...formSteps, ...steps.filter((step) => !formSteps.includes(step))] : steps,
    related: article.related.filter((id) => allowed(topicsById.get(id)?.requires, capabilities)),
  };
}

function normalize(text) {
  return text.toLocaleLowerCase("uk").replace(/[’ʼ']/g, "").replace(/\s+/g, " ").trim();
}

export function searchArticles(query, environment) {
  const terms = normalize(query).split(" ").filter(Boolean);
  return articles
    .map(({ id }) => visibleArticle(id, environment))
    .filter(Boolean)
    .filter(({ id, title, aliases, entry, steps, returnTo }) => {
      const corpus = normalize([title, aliases, guideDirectionFor(id)?.title, entry, returnTo,
        ...steps.flatMap(({ action, expected, recovery }) => [action, expected, recovery]),
      ].join(" "));
      return terms.every((term) => corpus.includes(term));
    });
}
