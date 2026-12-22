const pluralRules = new Intl.PluralRules("uk");

export const GROUP_METHODS = {
  climate: "Соціально-психологічний клімат",
  sociometry: "Соціометричне дослідження",
  morale: "Морально-психологічний стан",
  readiness: "Готовність до виконання обов’язків",
  leadership: "Авторитет і лідерство",
};

export function countedNoun(count, one, few, many) {
  const form = pluralRules.select(count);
  return form === "one" ? one : form === "few" ? few : many;
}

export const isActiveAttempt = ({ status }) => status === "assigned" || status === "in_progress";

export function attemptWorkPath(attempt) {
  return attempt.assessment && isActiveAttempt(attempt)
    ? `/assessments/${attempt.assessment.id}`
    : `/questionnaires/${attempt.id}`;
}

export function attemptActionLabel(attempt) {
  if (attempt.status === "scored") return "Результат";
  if (attempt.status === "cancelled") return "Переглянути";
  if (attempt.assessment) return "Відкрити набір";
  return attempt.status === "in_progress" ? "Продовжити" : "Розпочати";
}

export function editionLabel(version) {
  const source = /^source-(\d{4})-(0[1-9]|1[0-2])-draft-(\d+)$/.exec(version);
  if (source) {
    const month = new Intl.DateTimeFormat("uk-UA", { month: "long", timeZone: "UTC" })
      .format(new Date(Date.UTC(Number(source[1]), Number(source[2]) - 1)));
    return `№ ${source[3]} · ${month} ${source[1]}`;
  }
  const annex = /^annex-a-(\d+)$/.exec(version);
  return annex ? `№ ${annex[1]} · додаток А` : version;
}

// Automatic results retain their original storage keys for audit and export.
export function scaleResultLabel(key) {
  const stored = /^(.+) \[([^\]]+)\] \(([^)]+)\)$/.exec(key);
  if (!stored) return key;
  const [, label, , unit] = stored;
  return `${label} (${unit === "T" ? "T-бал" : unit})`;
}
