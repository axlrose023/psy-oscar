import { articles } from "./articles.js";

export const goals = [
  { id: "people", topic: "people", title: "Знайти людину", primary: true },
  { id: "visit", topic: "visit", title: "Провести прийом і тестування", primary: true },
  { id: "event", topic: "calendar", title: "Запланувати захід", primary: true },
  { id: "case", topic: "selection", title: "Зареєструвати або продовжити справу ППВ", primary: true },
  { id: "adapt", topic: "adaptation", title: "Внести етап адаптації", primary: true },
  { id: "test", topic: "assign", title: "Призначити й провести тест", primary: true },
  { id: "paper", topic: "results", title: "Внести результат із бланка" },
  { id: "event-update", topic: "calendar", title: "Перенести, скасувати або завершити захід" },
  { id: "person-report", topic: "reports", title: "Підготувати звіт за людиною", requires: "workspace" },
  { id: "person-new", topic: "people", title: "Додати людину" },
  { id: "work", topic: "day", title: "Знайти заплановану роботу" },
  { id: "screen", topic: "screening", title: "Провести скринінг" },
  { id: "group", topic: "group", title: "Оформити групове дослідження" },
  { id: "training", topic: "training", title: "Облікувати заняття ППсП", requires: "workspace" },
  { id: "plan", topic: "plan", title: "Записати план допомоги або наступну зустріч" },
  { id: "recovery", topic: "recovery-work", title: "Оформити відновлення" },
  { id: "other", topic: "recovery-work", title: "Облікувати додаткову роботу" },
  { id: "task", topic: "tasks", title: "Створити або виконати задачу" },
  { id: "report", topic: "reports", title: "Підготувати звіт", requires: "workspace" },
  { id: "review", topic: "selection-review", title: "Перевірити повторне ППВ", requires: "selectionReview" },
  { id: "staff", topic: "staff", title: "Переглянути доступ працівника", requires: "admin" },
  { id: "registry", topic: "registry", title: "Зареєструвати переданий документ", contextOnly: true },
  { id: "transfer", topic: "transfer", title: "Оформити передачу відповідальності", contextOnly: true },
];

export const goalGroups = [
  ["Початок роботи", ["people", "person-new", "work"]],
  ["Допомога та супровід", ["visit", "plan", "recovery"]],
  ["Тестування", ["test", "paper"]],
  ["ППВ та адаптація", ["case", "adapt", "review"]],
  ["Заходи й облік роботи", ["event", "event-update", "screen", "group", "training", "other"]],
  ["Задачі та звіти", ["task", "report", "person-report"]],
  ["Службові дії", ["staff", "registry", "transfer"]],
];

export function availableGoals(capabilities, topic) {
  return goals.filter((goal) => (!goal.requires || capabilities[goal.requires] === true) &&
    (!goal.contextOnly || (goal.topic === topic && capabilities[goal.id + "Guidance"] === true)));
}

export function guidanceText(key) {
  if (!key) return undefined;
  for (const article of articles) {
    const step = article.steps.find((step) => step.guide === key);
    if (step) return step.short || [step.action, step.expected];
  }
}

export function sameRecords(bound, records) {
  return Object.entries(records).every(([kind, id]) => !id || !bound[kind] || bound[kind] === id);
}

const operations = {
  test: ["attempt.assign", "attempt.review", "assessment.assign", "assessment.review"],
  paper: ["paper.save"],
  "event-update": ["event.complete", "event.change"],
  "person-new": ["person.create"],
  people: ["person.create"],
  visit: ["visit.create", "visit.save", "visit.complete", "attempt.assign", "attempt.review"],
  event: ["event.plan"],
  case: ["case.create", "case.change"],
  adapt: ["period.create", "stage.save"],
  screen: ["event.plan", "attempt.assign", "screen.result", "group.save", "group.finish"],
  group: ["group.save", "group.finish", "climate.issue", "climate.close"],
  training: ["event.plan", "training.save", "event.complete"],
  plan: ["plan.save", "plan.contact"],
  recovery: ["event.plan", "event.complete", "recovery.save"],
  other: ["event.plan", "event.complete", "other.save"],
  task: ["task.create", "task.start", "task.submit", "task.complete", "task.approve"],
  review: ["case.change"], registry: ["registry.commit"], transfer: ["transfer.confirm"],
};

export function acceptGuidance(run, token, operation, records) {
  if (!run || run.token !== token || !operations[run.goal.id]?.includes(operation) ||
      !sameRecords(run.records, records)) return run;
  const identified = Object.fromEntries(Object.entries(records).filter(([, id]) => typeof id === "string" && id.length > 0));
  return { ...run, records: { ...run.records, ...identified }, confirmed: { ...run.confirmed, [operation]: true } };
}
