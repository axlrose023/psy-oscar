import { ACTIVITY_TYPES } from "../data.js";
import { visibleArticle } from "./guide-topics.js";

const overviews = [
  {
    id: "selection",
    title: "ППВ · від направлення до закриття справи",
    summary: "Оформити направлення, етапи й матеріали однієї справи.",
    aliases: "професійно психологічний відбір справа повторне ппв згода",
    topics: ["selection", "selection-materials", "selection-review", "registry"],
    goals: ["case", "review"],
    start: "Знайдіть справу за направленням. Якщо справи ще немає і реєстрація доступна, виберіть «Зареєструвати справу».",
    steps: [
      ["Направлення.", "Після запису телефоном уточніть реквізити направлення в тій самій справі."],
      ["Волевиявлення.", "Оформіть Г.I та зафіксуйте рішення. За відмови або припинення участі робота зупиняється. Після паузи поверніться до цієї справи, коли участь поновлено."],
      ["Етапи й матеріали.", "Фіксуйте проведені етапи I–V та долучайте матеріали до справи. Перед II етапом перевірте допуск."],
      ["Повторне ППВ.", "Психолог готує матеріали. Якщо справа очікує рішення, керівник приймає його й оформлює підставу у передбаченому стані. Після рішення продовжте в тій самій справі."],
    ],
    done: "Після V етапу відповідальний психолог долучає підписаний протокол і, коли дія доступна, натискає «Закрити справу». Статус і матеріали перевірте в журналі справ. Якщо довідку передано на реєстрацію, її номер вносить призначений діловод.",
  },
  {
    id: "support",
    title: "Супровід · прийом і план допомоги",
    summary: "Завершити прийом і визначити, чи потрібен план допомоги.",
    aliases: "псс кпс консультація зустріч наступний контакт ведення випадку",
    topics: ["visit", "plan", "transfer", "handoff"],
    goals: ["visit", "plan"],
    start: "Відкрийте запланований прийом або знайдіть людину в «Особовий склад». Звірте дату й час, особливо якщо прийомів за день кілька.",
    steps: [
      ["Запис прийому.", "Звірте підставу й внесіть відомості про зустріч. Збережіть запис цього прийому."],
      ["Тестування за потреби.", "Призначте тест із «Тестування цього прийому». Після оцінювання поверніться до того самого прийому й перевірте результат."],
      ["Рішення після зустрічі.", "Внесіть висновок і рекомендації. Якщо цього достатньо, завершіть прийом. Для тривалої роботи створіть план допомоги або приєднайте прийом до чинного плану. Збережіть зміни в прийомі та плані окремо."],
      ["Наступна зустріч.", "Скористайтеся «Запланувати наступний контакт» у прийомі або «Запланувати прийом» у чинному плані. Продовжуйте роботу в тому самому плані."],
    ],
    done: "Відповідальний психолог завершує проведений прийом. План допомоги має окремий підсумок. Якщо роботу передають, керівник оформлює передачу, а наступник відкриває той самий план після набуття чинності. Записи залишаються у КПС людини.",
  },
  {
    id: "adaptation",
    title: "Адаптація · період і етапи",
    summary: "Оформити етапи адаптації та завершити період.",
    aliases: "перший контракт кадрова дата г.xii г.xiii передача",
    topics: ["adaptation", "registry", "transfer"],
    goals: ["adapt"],
    start: "У «Адаптація» в досьє звірте кадрову дату, період і відповідального. Якщо періоду немає, перевірте повідомлення про доступ. За ввімкненої можливості період відкриває адміністратор. Потім поверніться до досьє цієї людини.",
    steps: [
      ["Зустріч.", "Відкрийте потрібний етап і, якщо зустрічі ще немає, виберіть «Запланувати зустріч»."],
      ["Результат етапу.", "Відповідальний психолог вносить фактичні дати й висновок. Для продовження пізніше виберіть «Зберегти етап». Коли роботу за етапом виконано, виберіть «Завершити етап». У завершеному етапі доступний «Проєкт довідки» Г.XIII."],
      ["Продовження.", "Перейдіть до наступного етапу. За наявності підстави оформіть додатковий етап. Якщо відповідальний змінюється, керівник оформлює передачу того самого періоду."],
    ],
    done: "Після всіх етапів окремо завершіть період і перевірте його в історії адаптації. Якщо підписану довідку передано на реєстрацію, її номер вносить призначений діловод.",
  },
  {
    id: "screening",
    title: "Іменний скринінг · від заходу до результату",
    summary: "Зафіксувати результат учасника саме за його заходом.",
    aliases: "скринінгове обстеження учасник кпс бланк тест",
    topics: ["screening", "assign", "results"],
    goals: ["screen"],
    start: "У плануванні відкрийте потрібний захід «Скринінг» або заплануйте його й додайте учасників.",
    steps: [
      ["Учасник.", "Виберіть людину зі складу цього заходу. Для дослідження без іменного результату відкрийте інструкцію з групових досліджень."],
      ["Спосіб внесення.", "Психолог призначає тестування з цього заходу або вибирає «Внести результат із бланка», якщо результат уже отримано на папері."],
      ["Перевірка.", "Після оцінювання або внесення результату звірте «Внесено за цим заходом» і КПС вибраної людини. Якщо потрібна консультація, домовтеся про окремий прийом."],
    ],
    done: "Після проведення відповідальний психолог вносить фактичну кількість і відмічає захід як «Виконано». Підтверджений іменний результат залишається в КПС.",
  },
  {
    id: "group",
    title: "СПД і груповий скринінг · дослідження підрозділу",
    summary: "Завершити групове дослідження й перевірити підсумок заходу.",
    aliases: "соціально психологічна діагностика дослідження підрозділів клімат анонімне опитування",
    topics: ["group", "screening"],
    goals: ["group"],
    start: "У плануванні виберіть «Дослідження підрозділів». У потрібному заході відкрийте «Групові дослідження».",
    steps: [
      ["Підготовка.", "Відповідальний психолог звіряє захід, підрозділ, підставу й чисельність."],
      ["Паперове дослідження.", "Внесіть показники та дані про бланки. Звірте охоплення й висновок. Чернетка дозволяє продовжити пізніше. Готовий підсумок оформіть через «Завершити й зафіксувати»."],
      ["Анонімна анкета.", "Якщо ця можливість доступна, створіть одноразові посилання. Після приймання анкет виберіть «Завершити збір»."],
    ],
    done: "Психолог перевіряє стан протоколу або збору й доступний груповий підсумок у тому самому заході. Анонімні відповіді зберігаються в межах групового дослідження.",
  },
  {
    id: "training",
    title: "ППсП · від річного плану до обліку заняття",
    summary: "Зафіксувати участь і фактичні навчальні години заняття.",
    aliases: "психологічна підготовка тема навчальні години явка розклад урок",
    topics: ["training", "calendar", "reports"],
    goals: ["training"],
    start: "У «Облік ППсП» відкрийте «Річний план» і виберіть тему. Якщо заняття вже є, відкрийте його з розкладу або журналу.",
    steps: [
      ["Планування.", "У рядку теми виберіть «Запланувати заняття» й звірте дату та учасників. Кожне заняття теми має власний запис."],
      ["Фактичний облік.", "Після проведення відкрийте «Внести облік». Відповідальний фахівець звіряє ведучого, участь і фактичні навчальні години та натискає «Зберегти облік»."],
      ["Завершення заняття.", "Виберіть «До завершення заняття» й після перевірки обліку натисніть «Виконано»."],
    ],
    done: "Перевірте виконане заняття в «Журнал занять» і фактичні дані у «Звіт» за потрібний період.",
  },
  {
    id: "recovery",
    title: "Психологічне відновлення",
    summary: "Зафіксувати професійний запис і фактичну участь.",
    aliases: "індивідуальне групове відновлення явка професійний запис супровід",
    topics: ["recovery-work", "calendar"],
    goals: ["recovery"],
    start: "Для однієї людини відкрийте «Журнал супроводу» → «Запланувати відновлення». Для групи в «Новий захід» виберіть «Відновлення» та груповий формат.",
    steps: [
      ["Планування.", "Відповідальний психолог звіряє учасників або підрозділ і зберігає запланований захід."],
      ["Запис після зустрічі.", "Внесіть професійний запис відновлення. Окремо вкажіть короткий підсумок для календаря."],
      ["Фактична участь.", "Вкажіть, чи була присутня людина, або відмітьте присутніх у групі. Після перевірки внесіть факт через «Виконано»."],
    ],
    done: "Перевірте статус заходу й підтверджену участь в історії. Наступну зустріч плануйте за потреби.",
  },
  {
    id: "other",
    title: "Додаткові заходи · облік іншої роботи",
    summary: "Облікувати виконаний захід за видом роботи й підставою.",
    aliases: "додаткова робота додатковий захід отримувач фахівець",
    topics: ["recovery-work", "calendar"],
    goals: ["other"],
    start: "У плануванні виберіть «Новий захід» → «Додаткові» → «Облік додаткової роботи». Якщо захід уже заплановано, відкрийте його в календарі.",
    steps: [
      ["Вид і підстава.", "Виконавець зазначає вид роботи й підставу. Якщо для цього виду потрібен отримувач, виберіть «Отримувач-фахівець»."],
      ["Планування.", "Звірте дату та відповідального й збережіть запланований захід."],
      ["Виконання.", "Після проведення виконавець вносить підсумок і фактичні дані та вибирає «Виконано»."],
    ],
    done: "Перевірте статус і облік виконавця в записі календаря. Для дозволеного виправлення скористайтеся «Уточнити облік».",
  },
];

export function processOverviews(environment, query = "") {
  const normalize = (text) => text.toLocaleLowerCase("uk").replace(/[’ʼ']/g, "");
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  return overviews.filter(({ topics, title, summary, aliases }) => {
    const text = normalize(`${title} ${summary} ${aliases} з чого почати`);
    return visibleArticle(topics[0], environment) && terms.every((term) => text.includes(term));
  });
}

const topicProcesses = {
  selection: "selection", "selection-materials": "selection", "selection-review": "selection",
  visit: "support", plan: "support", adaptation: "adaptation",
  screening: "screening", group: "group", training: "training",
};
const activityProcesses = {
  ppv: "selection", ppsp: "training", adaptation: "adaptation", screening: "screening",
  spd: "group", recovery: "recovery", other: "other",
};
const eventTopics = new Set(["calendar", "screening", "group", "training", "recovery-work"]);
const testingTopics = new Set(["assign", "handoff", "results"]);

export function overviewForTopic(topic) {
  return Object.hasOwn(topicProcesses, topic) ? topicProcesses[topic] : null;
}

export function hasProcessEntry(topic) {
  return Object.hasOwn(topicProcesses, topic) || eventTopics.has(topic) || testingTopics.has(topic) ||
    ["registry", "transfer", "people", "day", "first", "reports", "tasks"].includes(topic);
}

function planningOverview(search) {
  const params = new URLSearchParams(search);
  const selected = (params.get("activity") || "").split(",");
  const activities = ACTIVITY_TYPES.filter(({ value }) => selected.includes(value));
  const object = params.get("object");
  const matches = new Set(activities.map(({ value }) => {
    if (value === "screening" && object === "group") return "group";
    if (value === "aid" && object === "person") return "support";
    return activityProcesses[value];
  }));
  return matches.size === 1 ? [...matches][0] ?? null : null;
}

function eventOverview(layer, activity, topic, search) {
  if (activity === "aid") {
    // The calendar type alone also covers group work. Look for the existing visit entry.
    const visit = [...layer.querySelectorAll("button")].some((button) => button.textContent.trim() === "Запис прийому");
    return visit ? "support" : null;
  }
  if (activity === "screening") {
    const group = layer.querySelector('[data-guide="group.open"]');
    const named = layer.querySelector('[data-guide="screen.assign"]');
    if (topic === "group" || (group && (!named || planningOverview(search) === "group"))) return "group";
    return named && !group ? "screening" : null;
  }
  return activityProcesses[activity] ?? null;
}

export function processContextFor(location, topic, capabilities, layer, hintTopic) {
  const pathname = location.pathname.replace(/\/$/, "") || "/";
  const { search, state } = location;
  if (eventTopics.has(topic)) {
    if (hintTopic === "screening") return "screening";
    // Read the existing event form selection at the moment Help opens. Its topic is
    // intentionally still shared by recovery and extra work.
    const selected = layer?.querySelector('[data-guide^="event.type."][aria-checked="true"]');
    if (selected) return eventOverview(layer, selected.dataset.guide.slice("event.type.".length), topic, search);
    if (!layer && pathname === "/planning") return planningOverview(search);
  }
  if (topic === "registry") {
    for (const [id, actions] of [
      ["adaptation", ["adaptationSend", "adaptationRegister"]],
      ["selection", ["selectionSend", "selectionRegister"]],
      ["support", ["careSend", "careRegister"]],
    ]) {
      if (actions.some((action) => Object.hasOwn(capabilities ?? {}, action))) return id;
    }
  }
  if (testingTopics.has(topic) && state?.returnState?.reopenEvent?.testPerson) return "screening";
  if (testingTopics.has(topic) && typeof state?.returnTo === "string" && /^\/care\/visits\/[^/?]+/.test(state.returnTo)) {
    return "support";
  }
  if (topic === "registry" || topic === "transfer") {
    if (/^\/(care\/|responsibility\/plans\/)/.test(pathname)) return "support";
    if (/^\/(adaptation\/periods\/|responsibility\/periods\/)/.test(pathname)) return "adaptation";
    if (/^\/selection\//.test(pathname)) return "selection";
  }
  return overviewForTopic(topic);
}
