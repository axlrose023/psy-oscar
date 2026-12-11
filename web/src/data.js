export const NAV = [
  { id: "home",          section: "workplace",  code: "01", label: "Головна" },
  { id: "psychologists", section: "workplace",  code: "02", label: "Психологи", adminOnly: true },
  { id: "respondents",   section: "workplace",  code: "03", label: "Особовий склад" },
  { id: "planning",      section: "activities", code: "04", label: "Планування" },
  { id: "tasks",         section: "activities", code: "05", label: "Задачі" },
  { id: "testing",       section: "activities", code: "06", label: "Тестування" },
  { id: "reports",       section: "future",     code: "07", label: "Звіти", disabled: true, adminOnly: true },
  { id: "library",       section: "future",     code: "08", label: "Бібліотека", disabled: true },
  { id: "profile",       section: "service",    code: "09", label: "Профіль" },
  { id: "settings",      section: "service",    code: "10", label: "Налаштування", disabled: true },
];

export const ACTIVITY_TYPES = [
  { code: "ППВ",   value: "ppv",        label: "ППВ",         full: "Професійно-психологічний відбір" },
  { code: "ППсП",  value: "ppsp",       label: "ППсП",        full: "Психологічна підготовка" },
  { code: "АДАПТ", value: "adaptation", label: "Адаптація",   full: "Адаптаційна робота" },
  { code: "СКРІН", value: "screening",  label: "Скринінг",    full: "Скринінгове обстеження" },
  { code: "СПД",   value: "spd",        label: "СПД",         full: "Соц.-психологічна діагностика" },
  { code: "ДОПОМ", value: "aid",        label: "Допомога",    full: "Психологічна допомога" },
  { code: "ВІДН",  value: "recovery",   label: "Відновлення", full: "Психологічне відновлення" },
  { code: "ІНШЕ",  value: "other",      label: "Додаткові",   full: "Додаткові заходи" },
];

// Військові звання — для підказок у полі. Поле лишається текстовим:
// у картці може бути працівник без звання або спеціальне звання.
export const MILITARY_RANKS = [
  "солдат", "старший солдат",
  "молодший сержант", "сержант", "старший сержант",
  "головний сержант", "штаб-сержант", "майстер-сержант",
  "старший майстер-сержант", "головний майстер-сержант",
  "молодший лейтенант", "лейтенант", "старший лейтенант",
  "капітан", "майор", "підполковник", "полковник",
  "бригадний генерал", "генерал-майор", "генерал-лейтенант",
];

export const PERSONNEL_CATEGORIES = [
  { value: "candidate", label: "Кандидат", short:"К", extended:true },
  { value: "discharged", label: "Звільнений з військової служби", short:"ЗВ", extended:true },
  { value: "officer",  label: "Офіцер",      short: "ОФ" },
  { value: "contract", label: "Контрактник", short: "КС" },
  { value: "employee", label: "Працівник",   short: "ПР" },
  { value: "family",   label: "Члени сімей", short: "ЧС" },
];

// Напрями, на які поширюється закріплення психолога (Інструкція: ППВ, ППсП, ПсС)
export const ASSIGNMENT_SCOPES = [
  { value: "ppv",  label: "ППВ",  full: "Професійно-психологічний відбір" },
  { value: "ppsp", label: "ППсП", full: "Професійно-психологічна підготовка" },
  { value: "pss",  label: "ПсС",  full: "Психологічний супровід" },
];

// Склад протоколу ППВ (додаток 10). Аудіо/відео тут немає навмисно —
// для них Інструкція вимагає лише назву файлу та обліковий номер комп'ютера.
export const PROTOCOL_ITEMS = [
  { key: "referral",           label: "Направлення на ППВ" },
  { key: "consent",            label: "Згода на проходження ППВ" },
  { key: "autobiography",      label: "Автобіографія кандидата" },
  { key: "questionnaire",      label: "Анкета кандидата / військовослужбовця" },
  { key: "certificate_copy",   label: "Другий примірник довідки про результати обстеження" },
  { key: "test_materials",     label: "Роздруковані матеріали, заповнені бланки, проєктивні методики" },
  { key: "interview_protocol", label: "Протокол психодіагностичної бесіди" },
  { key: "supervision_form",   label: "Бланк супервізії (за наявності)" },
  { key: "other_materials",    label: "Інші матеріали" },
];

export const WEEKDAYS = [
  "Неділя", "Понеділок", "Вівторок", "Середа", "Четвер", "П'ятниця", "Субота",
];

export const METHODIC_CATEGORIES = [
  { value: "main",       label: "Основні" },
  { value: "additional", label: "Додаткові" },
  { value: "other",      label: "Інші" },
  { value: "custom",     label: "Власні" },
];

// Види службової діяльності — додаток 5 наказу УДО від 03.02.2025 № 88.
// Список підказок: поле лишається текстовим, бо перелік у наказі може розширюватись.
export const SERVICE_ACTIVITIES = [
  "Особиста охорона",
  "Об'єктова охорона",
  "Виїзна охорона",
  "Оперативне забезпечення",
  "Кадрове забезпечення",
  "Призначення на керівну посаду вперше",
];

export const PPV_VERDICTS = [
  { value: "recommended",                  label: "Рекомендований",              color: "#2D7A3A" },
  { value: "recommended_with_conditions",  label: "Рекомендований за умов",      color: "#D97706" },
  { value: "not_recommended",              label: "Не рекомендований",           color: "#C0392B" },
];

export const TASK_PRIORITIES = [
  { value: "low",      label: "Низький",   color: "#5f655c" },
  { value: "medium",   label: "Середній",  color: "#455f73" },
  { value: "high",     label: "Високий",   color: "#80612d" },
  { value: "critical", label: "Критичний", color: "#895343" },
];

export const TASK_STATUSES = [
  { value: "created",            label: "Створено",          color: "#5f655c" },
  { value: "assigned",           label: "Призначено",        color: "#455f73" },
  { value: "in_progress",        label: "Виконується",       color: "#80612d" },
  { value: "under_review",       label: "На перевірці",      color: "#695d77" },
  { value: "revision_requested", label: "На доопрацювання",  color: "#895343" },
  { value: "completed",          label: "Виконано",          color: "#46694f" },
];

export const AFFIRMATIONS = [
  "Я залишаюсь спокійним джерелом підтримки для тих, хто цього потребує.\n— афірмація психолога",
  "Моя присутність і увага вже є частиною зцілення.\n— афірмація психолога",
  "Я приймаю себе таким, яким я є, і дозволяю собі бути недосконалим.\n— афірмація психолога",
  "Я слухаю не лише слова, а й тишу між ними.\n— афірмація психолога",
  "Сьогодні я обираю співчуття замість осуду — до інших і до себе.\n— афірмація психолога",
  "Я маю право на втому. Турбота про себе — основа моєї роботи.\n— афірмація психолога",
  "Кожна розмова має значення, навіть якщо результати не видно одразу.\n— афірмація психолога",
  "Я довіряю своєму професійному досвіду й продовжую вчитися.\n— афірмація психолога",
  "Чужі емоції — не моя ноша. Я можу бути поруч, не розчиняючись у них.\n— афірмація психолога",
  "Першим обов'язком психолога є слухати — мовчанням та увагою лікувати те, чого слова ще не торкнулись.\n— з методичних настанов УДО",
  "Психологічна стійкість — не відсутність страху, а здатність діяти попри нього.\n— з методичних настанов УДО",
  "Турбота про особовий склад починається з розуміння.\n— принципи психологічного забезпечення УДО",
];
